// Run: node --test scripts/test-import-guard.mjs
// The guard runs in public GitHub runners before any download. Static checks always run; the redirect
// test runs the real guard with its network replaced and needs a local Python 3 (skipped without one).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { root } from "./harness.mjs";
import {
  BLOCKED_IMPORT_HOSTS, BLOCKED_IMPORT_MESSAGE, KICK_MEDIA_HOSTS, SUPPORTED_IMPORT_HOSTS,
} from "../src/lib/blockedImportHosts.ts";

const py = fs.readFileSync(path.join(root, "scripts/import_url_guard.py"), "utf8");
const tuple = (name) => [...py.match(new RegExp(`^${name} = \\(([^)]*)\\)`, "m"))[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const constant = (name) => py.match(new RegExp(`^${name} = "([^"]+)"`, "m"))[1];

test("the guard's lists and message match the server's", () => {
  assert.deepEqual(tuple("BLOCKED_HOSTS"), [...BLOCKED_IMPORT_HOSTS]);
  assert.deepEqual(tuple("SUPPORTED_HOSTS"), [...SUPPORTED_IMPORT_HOSTS]);
  assert.deepEqual(tuple("KICK_MEDIA_HOSTS"), [...KICK_MEDIA_HOSTS]);
  // Must match the production NEXT_PUBLIC_SITE_URL host (owner to confirm); a mismatch fails closed.
  assert.deepEqual(tuple("SITE_HOSTS"), ["clipdash.org", "www.clipdash.org", "clip-scheduler.vercel.app"]);
  assert.deepEqual(tuple("BLOCKED_EXTRACTOR_PREFIXES"), ["Youtube", "TikTok", "Instagram", "Facebook", "Twitter"]);
  assert.equal(constant("BLOCKED_MESSAGE"), BLOCKED_IMPORT_MESSAGE);
});

const yml = (name) => fs.readFileSync(path.join(root, ".github/workflows", name), "utf8");
const isYtDlpRun = (line) => {
  const t = line.trim();
  return !t.startsWith("#") && !t.includes("pip install") && !t.includes("--version") && !t.includes("name:")
    && /(^|[\s(])yt-dlp(\s|\\|$)/.test(t);
};

test("import-clip.yml reads only job_id from its inputs and has no YouTube retry", () => {
  const text = yml("import-clip.yml");
  assert.ok(!/\$\{\{ inputs\.(?!job_id\b)/.test(text), "an input other than job_id is read");
  assert.ok(!/player_client/.test(text));
  assert.ok(!/youtube\\\.com\|youtu\\\.be/.test(text));
  assert.match(text, /import_url_guard\.py hosts \/tmp\/job_source_url\.txt/);
  assert.match(text, /import_job_secrets/);
});

for (const name of ["import-clip.yml", "ai-clips.yml"]) {
  test(`${name}: the guard is checked out and every yt-dlp run comes after the extractor check`, () => {
    const lines = yml(name).split(/\r?\n/);
    assert.ok(lines.some((l) => l.trim() === "scripts/import_url_guard.py" || l.includes("sparse-checkout: scripts/import_url_guard.py")));
    const firstGuard = lines.findIndex((l) => l.includes("import_url_guard.py extractor"));
    assert.ok(firstGuard > 0, "no extractor check");
    for (const [i, line] of lines.entries()) {
      if (isYtDlpRun(line)) assert.ok(i > firstGuard, `line ${i + 1} runs yt-dlp before the guard`);
    }
  });
}

test("import-clip.yml checks the Kick direct link before its yt-dlp fallback", () => {
  const lines = yml("import-clip.yml").split(/\r?\n/);
  const fallback = lines.findIndex((l, i) => isYtDlpRun(l) && lines.slice(i, i + 6).join("\n").includes("EFFECTIVE_DIRECT_URL"));
  assert.ok(fallback > 0);
  assert.ok(lines.slice(fallback - 3, fallback).some((l) => l.includes("import_url_guard.py extractor direct /tmp/direct_url")));
});

test("the extractor allow-lists are the supported sources only", () => {
  // SUPPORTED_IMPORT_HOSTS (src/lib/blockedImportHosts.ts); ai-clips takes Twitch only.
  assert.equal(constant("IMPORT_EXTRACTORS"), "twitch:.*,kick:.*,reddit,vimeo.*");
  assert.equal(constant("AI_CLIPS_EXTRACTORS"), "twitch:.*");
  assert.equal(constant("DIRECT_EXTRACTORS"), "generic");
});

test("every yt-dlp run is restricted with --use-extractors, and the guard uses the matching profile", () => {
  const expectFor = { "ai-clips.yml": () => constant("AI_CLIPS_EXTRACTORS"),
    "import-clip.yml": (block) => (block.includes("EFFECTIVE_DIRECT_URL") ? constant("DIRECT_EXTRACTORS") : constant("IMPORT_EXTRACTORS")) };
  for (const [name, expected] of Object.entries(expectFor)) {
    const lines = yml(name).split(/\r?\n/);
    for (const [i, line] of lines.entries()) {
      if (!isYtDlpRun(line)) continue;
      const block = lines.slice(i, i + 10).join("\n");
      const m = block.match(/--use-extractors "?([^"\s]+)"?/);
      assert.ok(m, `${name} line ${i + 1}: yt-dlp without --use-extractors`);
      assert.equal(m[1], expected(block), `${name} line ${i + 1}`);
    }
  }
  assert.match(yml("import-clip.yml"), /import_url_guard\.py extractor import \/tmp\/job_source_url\.txt/);
  assert.match(yml("ai-clips.yml"), /import_url_guard\.py extractor ai-clips \/tmp\/job_source_url\.txt/);
});

/** The run: body of the named step (the lines indented under it, up to the next step). */
const stepText = (name, step) => {
  const lines = yml(name).split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === `- name: ${step}`);
  assert.ok(start > 0, `${name}: no step "${step}"`);
  const end = lines.findIndex((l, i) => i > start && /^\s+- (name|uses):/.test(l));
  return lines.slice(start, end > 0 ? end : undefined).join("\n");
};

test("yt-dlp output goes to a log file only, never to the public run log", () => {
  for (const name of ["import-clip.yml", "ai-clips.yml"]) {
    const lines = yml(name).split(/\r?\n/);
    for (const [i, line] of lines.entries()) {
      if (!isYtDlpRun(line)) continue;
      let j = i;
      while (lines[j].trimEnd().endsWith("\\")) j++;
      const call = lines.slice(i, j + 1).join("\n");
      assert.ok(!/\|\s*tee\b/.test(call), `${name} line ${i + 1}: yt-dlp output is piped to tee`);
      assert.match(call, />>?\s*\/tmp\/\S+\s+2>&1|2>\/tmp\/|\$\(yt-dlp/, `${name} line ${i + 1}: yt-dlp output is not redirected to a file`);
    }
  }
});

test("every ::add-mask:: escapes % first and is never fed a multi-line value", () => {
  for (const name of ["import-clip.yml", "ai-clips.yml"]) {
    for (const line of yml(name).split(/\r?\n/).filter((l) => l.includes("::add-mask::") && !l.trim().startsWith("#"))) {
      assert.match(line, /%25/, `${name}: ${line.trim()}`);
    }
  }
});

test("import-clip.yml only works on a pending clip-import job and masks what it reads from the row", () => {
  const load = stepText("import-clip.yml", "Load job");
  assert.match(load, /select=[a-z_,]*status/);
  assert.match(load, /select=[a-z_,]*source_platform/);
  assert.match(load, /"pending"/);
  assert.match(load, /\("twitch", "kick", "reddit", "vimeo"\)/);
  for (const value of ["team_id", "user_id", "url", "direct"]) assert.match(load, new RegExp(`mask\\(${value}\\)`));
  const failed = stepText("import-clip.yml", "Mark failed on error");
  assert.match(failed, /status=neq\.done/);
  assert.match(failed, /\[\[ "\$JOB_ID" =~ \^\[0-9a-fA-F-\]\{36\}\$ \]\]/);
  const del = stepText("import-clip.yml", "Delete credential");
  assert.match(del, /SUPABASE_URL: \$\{\{ secrets\.SUPABASE_URL \}\}/);
  assert.match(del, /job_not_ours/);
  // The title travels in a file, not through a step's env (env values are printed in log headers).
  assert.ok(!/TITLE: \$\{\{/.test(yml("import-clip.yml")));
});

test("import-clip.yml checks the Kick direct link's hosts before curl and fetches only the checked URL", () => {
  const download = stepText("import-clip.yml", "Download clip");
  const guard = download.indexOf("import_url_guard.py kick /tmp/direct_url /tmp/direct_url_final");
  const curl = download.search(/HTTP_STATUS=\$\(curl /);
  assert.ok(guard > 0 && curl > guard, "the kick host check must come before curl");
  const curlCall = download.slice(curl, download.indexOf(")", download.indexOf('"$EFFECTIVE_DIRECT_URL"', curl)));
  assert.ok(!/(^|\s)-L(\s|$)/.test(curlCall), "curl follows redirects the guard did not check");
  assert.match(curlCall, /--max-redirs 0/);
  assert.match(curlCall, /--proto =https/);
  const fallback = download.indexOf("--use-extractors generic");
  assert.ok(download.lastIndexOf("import_url_guard.py kick", fallback) > curl, "the fallback re-checks the hosts");
});

test("ai-clips.yml takes the team and user from the job row, masked, not from inputs in a step's env", () => {
  const text = yml("ai-clips.yml");
  assert.ok(!/^\s+[A-Z_]+: \$\{\{ inputs\.(team_id|user_id) \}\}/m.test(text));
  const load = stepText("ai-clips.yml", "Load job settings");
  assert.match(load, /team_id,user_id/);
  assert.match(load, /mask\(team_id\)/);
  assert.match(load, /mask\(user_id\)/);
});

const python = ["python3", "python"].find((p) => spawnSync(p, ["-c", "print(1)"], { encoding: "utf8" }).stdout?.trim() === "1");

// Runs the guard's main() with the network replaced: every connection urllib opens is recorded (the
// host it would connect to) and answered from `responses` ("host/path" -> [status, Location]); any
// other socket use is recorded too and fails. So "not contacted" is measured, not assumed.
const HARNESS = String.raw`
import contextlib, http.client, importlib.util, io, json, socket, sys
sys.dont_write_bytecode = True
guard_path, scenario = sys.argv[1], json.loads(sys.argv[2])
spec = importlib.util.spec_from_file_location("guard", guard_path)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)
connections = []
def no_network(*args, **kwargs):
    connections.append("socket:" + str(args[0] if args else ""))
    raise OSError("network disabled in this test")
socket.getaddrinfo = no_network
socket.create_connection = no_network
class FakeSock:
    def __init__(self, host): self.host, self.sent = host, b""
    def sendall(self, data): self.sent += data
    def makefile(self, *args, **kwargs):
        target = self.sent.split(b"\r\n", 1)[0].decode("latin-1").split(" ")[1]
        status, location = scenario["responses"].get(self.host + target, [404, None])
        head = "HTTP/1.1 %d X\r\nContent-Length: 0\r\n" % status
        if location: head += "Location: " + location + "\r\n"
        return io.BytesIO((head + "\r\n").encode("utf-8"))
    def close(self): pass
def fake_connect(self):
    connections.append(self.host)
    self.sock = FakeSock(self.host)
http.client.HTTPSConnection.connect = fake_connect
http.client.HTTPConnection.connect = fake_connect
with contextlib.redirect_stdout(io.StringIO()):
    code = guard.main(scenario["argv"])
print(json.dumps({"code": code, "connections": connections}))
`;

test("hosts and kick modes refuse unsafe hops before contacting them", { skip: !python && "no Python 3 here" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guard-"));
  const urlFile = path.join(dir, "url.txt");
  const finalFile = path.join(dir, "final.txt");
  const errFile = path.join(dir, "err.txt");
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/proxy/i.test(k)));
  const run = (mode, url, responses = {}) => {
    fs.writeFileSync(urlFile, url);
    fs.rmSync(errFile, { force: true });
    fs.rmSync(finalFile, { force: true });
    const argv = mode === "kick" ? ["kick", urlFile, finalFile] : ["hosts", urlFile];
    const out = spawnSync(python, ["-I", "-c", HARNESS, path.join(root, "scripts/import_url_guard.py"),
      JSON.stringify({ argv, responses })], { encoding: "utf8", env: { ...env, GUARD_ERROR_FILE: errFile } });
    assert.equal(out.status, 0, out.stderr);
    return JSON.parse(out.stdout.trim().split(/\r?\n/).pop());
  };
  const START = "https://clips.twitch.tv/start";
  const redirectTo = (location) => run("hosts", START, { "clips.twitch.tv/start": [302, location] });
  try {
    // A redirect to a blocked host: refused as blocked, and only the first host was contacted.
    assert.deepEqual(redirectTo("https://www.youtube.com/watch?v=1"), { code: 3, connections: ["clips.twitch.tv"] });
    assert.equal(fs.readFileSync(errFile, "utf8").trim(), BLOCKED_IMPORT_MESSAGE);
    // Hosts that urllib or the socket layer would turn into youtube.com, IP literals, http: never requested.
    for (const location of [
      "https://%79outube.com/watch?v=1",
      "https://ｙｏｕｔｕｂｅ.com/watch?v=1",
      "https://127.0.0.1/x",
      "https://[::1]/x",
      "https://0x7f.0.0.1/x",
      "https://localhost/x",
      "https://user@clips.twitch.tv/x",
      "https://clips.twitch.tv:8443/x",
      "http://clips.twitch.tv/x",
    ]) {
      assert.deepEqual(redirectTo(location), { code: 4, connections: ["clips.twitch.tv"] }, location);
    }
    // Refused without any connection at all.
    assert.deepEqual(run("hosts", "https://youtu.be/abc"), { code: 3, connections: [] });
    assert.deepEqual(run("hosts", "https://ｙｏｕｔｕｂｅ.com/watch?v=1"), { code: 4, connections: [] });
    assert.deepEqual(run("hosts", "https://%79outube.com/watch?v=1"), { code: 4, connections: [] });
    assert.deepEqual(run("hosts", "http://clips.twitch.tv/start"), { code: 4, connections: [] });
    assert.deepEqual(run("hosts", "https://example.com/video.mp4"), { code: 4, connections: [] });
    assert.deepEqual(run("hosts", "file:///etc/passwd"), { code: 4, connections: [] });
    assert.deepEqual(run("hosts", ` ${START}`), { code: 4, connections: [] });
    assert.deepEqual(run("hosts", `${START}\n`), { code: 4, connections: [] });
    // A same-site redirect is followed to the end.
    assert.deepEqual(run("hosts", START, { "clips.twitch.tv/start": [301, "/ok"], "clips.twitch.tv/ok": [200, null] }),
      { code: 0, connections: ["clips.twitch.tv", "clips.twitch.tv"] });

    // Kick direct link: Kick's CDN, or our signed proxy for a CDN URL; every redirect must stay on the CDN.
    const cdn = "https://clips.kick.com/clip_1/playlist.m3u8";
    assert.deepEqual(run("kick", cdn, { "clips.kick.com/clip_1/playlist.m3u8": [200, null] }), { code: 0, connections: ["clips.kick.com"] });
    assert.equal(fs.readFileSync(finalFile, "utf8"), cdn);
    const proxy = `https://clipdash.org/api/kick-video-proxy?url=${encodeURIComponent("https://clips.kick.com/v.mp4")}&exp=1&sig=ab`;
    assert.deepEqual(run("kick", proxy, { [`clipdash.org${proxy.slice("https://clipdash.org".length)}`]: [206, null] }),
      { code: 0, connections: ["clipdash.org"] });
    assert.equal(fs.readFileSync(finalFile, "utf8"), proxy);
    assert.deepEqual(run("kick", cdn, { "clips.kick.com/clip_1/playlist.m3u8": [302, "https://evil.example/x"] }),
      { code: 4, connections: ["clips.kick.com"] });
    assert.ok(!fs.existsSync(finalFile), "no final URL is written for a refused link");
    assert.deepEqual(run("kick", proxy, { [`clipdash.org${proxy.slice("https://clipdash.org".length)}`]: [302, "https://clipdash.org/other"] }),
      { code: 4, connections: ["clipdash.org"] });
    // The proxy link's own host is pinned to SITE_HOSTS (exact match).
    const proxyQuery = `?url=${encodeURIComponent("https://clips.kick.com/v.mp4")}&exp=1&sig=ab`;
    for (const site of ["clipdash.org", "www.clipdash.org", "clip-scheduler.vercel.app"]) {
      assert.deepEqual(run("kick", `https://${site}/api/kick-video-proxy${proxyQuery}`,
        { [`${site}/api/kick-video-proxy${proxyQuery}`]: [206, null] }), { code: 0, connections: [site] }, site);
    }
    for (const bad of [
      `https://evil.example/api/kick-video-proxy${proxyQuery}`,
      `https://preview.clipdash.org/api/kick-video-proxy${proxyQuery}`,
      `https://other-app.vercel.app/api/kick-video-proxy${proxyQuery}`,
      `https://clipdash.org/api/kick-video-proxy/extra${proxyQuery}`,
      `https://clipdash.org/api/kick-proxy${proxyQuery}`,
      `http://clipdash.org/api/kick-video-proxy${proxyQuery}`,
    ]) {
      assert.deepEqual(run("kick", bad), { code: 4, connections: [] }, bad);
    }
    for (const bad of [
      "https://kick.com/streamer/clips/clip_1",
      "https://evil.example/clip.mp4",
      `https://clipdash.org/api/kick-video-proxy?url=${encodeURIComponent("https://evil.example/v.mp4")}`,
      `https://clipdash.org/api/other?url=${encodeURIComponent("https://clips.kick.com/v.mp4")}`,
      "http://clips.kick.com/v.mp4",
    ]) {
      assert.deepEqual(run("kick", bad), { code: 4, connections: [] }, bad);
    }
    assert.deepEqual(run("kick", `https://clipdash.org/api/kick-video-proxy?url=${encodeURIComponent("https://youtu.be/x")}`),
      { code: 3, connections: [] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
