// Run: node --test scripts/test-import-guard.mjs
// The guard runs in public GitHub runners before any download. Static checks always run; the live
// redirect test needs a local Python 3 and is skipped without one.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execFile, spawnSync } from "node:child_process";
import { root } from "./harness.mjs";
import { BLOCKED_IMPORT_HOSTS, BLOCKED_IMPORT_MESSAGE } from "../src/lib/blockedImportHosts.ts";

const py = fs.readFileSync(path.join(root, "scripts/import_url_guard.py"), "utf8");
const tuple = (name) => [...py.match(new RegExp(`^${name} = \\(([^)]*)\\)`, "m"))[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const constant = (name) => py.match(new RegExp(`^${name} = "([^"]+)"`, "m"))[1];

test("the guard's lists and message match the server's", () => {
  assert.deepEqual(tuple("BLOCKED_HOSTS"), [...BLOCKED_IMPORT_HOSTS]);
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
  // detectPlatform (src/app/api/imports/route.ts:14-21) minus blocked YouTube; ai-clips takes Twitch only.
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

const python = ["python3", "python"].find((p) => spawnSync(p, ["-c", "print(1)"], { encoding: "utf8" }).stdout?.trim() === "1");

test("hosts mode stops at a redirect to YouTube without contacting it", { skip: !python && "no Python 3 here" }, async () => {
  const server = http.createServer((req, res) => {
    if (req.url === "/to-youtube") { res.writeHead(302, { Location: "https://www.youtube.com/watch?v=1" }); return res.end(); }
    if (req.url === "/hop") { res.writeHead(301, { Location: "/ok" }); return res.end(); }
    res.writeHead(200); res.end("ok");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guard-"));
  const run = (url) => new Promise((resolve) => {
    fs.writeFileSync(path.join(dir, "url.txt"), url);
    execFile(python, ["-I", path.join(root, "scripts/import_url_guard.py"), "hosts", path.join(dir, "url.txt")],
      { env: { ...process.env, GUARD_ERROR_FILE: path.join(dir, "err.txt") } }, (err) => resolve(err ? err.code : 0));
  });
  try {
    assert.equal(await run(`${base}/to-youtube`), 3);
    assert.equal(fs.readFileSync(path.join(dir, "err.txt"), "utf8").trim(), BLOCKED_IMPORT_MESSAGE);
    assert.equal(await run("https://youtu.be/abc"), 3);
    assert.equal(await run(`${base}/hop`), 0);
    assert.equal(await run("file:///etc/passwd"), 4);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
