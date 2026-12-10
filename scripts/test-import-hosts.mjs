// Run: node --test scripts/test-import-hosts.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as hosts from "../src/lib/blockedImportHosts.ts";
import { loadModule, fakeDb, nextServer, teamAuthAs } from "./harness.mjs";

test("the blocked list is exactly the spec's", () => {
  assert.deepEqual([...hosts.BLOCKED_IMPORT_HOSTS], ["youtube.com", "youtu.be", "youtube-nocookie.com", "tiktok.com",
    "instagram.com", "facebook.com", "fb.watch", "x.com", "twitter.com", "t.co"]);
});

test("blocked: each host, its subdomains, short links, upper case and a trailing dot", () => {
  for (const u of ["https://youtu.be/abc", "https://m.youtube.com/watch?v=1", "https://www.youtube-nocookie.com/embed/1",
    "https://vm.tiktok.com/ZM1/", "https://www.instagram.com/reel/1", "https://fb.watch/x", "https://x.com/a/status/1",
    "https://mobile.twitter.com/a", "https://t.co/abc", "HTTPS://WWW.YOUTUBE.COM./watch?v=1", "not a url"]) {
    assert.equal(hosts.isBlockedImportUrl(u), true, u);
  }
});

test("allowed: Twitch and Kick, look-alikes, and a link that only mentions a blocked host", () => {
  for (const u of ["https://clips.twitch.tv/Abc", "https://www.twitch.tv/s/clip/Abc?ref=youtube.com",
    "https://kick.com/s/clips/clip_1", "https://notyoutube.com/v", "https://at.co/x", "https://fox.com/v",
    "https://youtube.com.evil.example/v"]) {
    assert.equal(hosts.isBlockedImportUrl(u), false, u);
  }
});

async function postImport(url, network) {
  const db = fakeDb({
    teams: () => ({ data: { plan: "creator", plan_status: "active" }, error: null }),
    uploads: () => ({ data: [], error: null }),
    import_jobs: (q) => ({ data: q.ops.includes("insert") ? { id: "job-1" } : null, error: null }),
  });
  const route = loadModule("src/app/api/imports/route.ts", {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }),
    "@/lib/storageLimits": { storageLimitBytes: () => 1e12 },
    "@/lib/kickProxySignature": { signKickVideoProxyUrl: () => "unused" },
    "@/lib/blockedImportHosts": hosts,
  }, { env: { GITHUB_PAT: "pat", GITHUB_REPO: "owner/repo" }, network });
  const res = await route.exports.POST(new Request("https://clipdash.test/api/imports", { method: "POST", body: JSON.stringify({ url }) }));
  return { res, body: await res.json(), db, route };
}

test("a blocked link is refused before anything is fetched or stored", async () => {
  for (const url of ["https://youtu.be/abc", "https://t.co/abc", "https://x.com/a/status/1"]) {
    const { res, body, db, route } = await postImport(url, []);
    assert.equal(res.status, 400, url);
    assert.deepEqual(body, { ok: false, error: hosts.BLOCKED_IMPORT_MESSAGE });
    assert.equal(route.requests.length, 0);
    assert.ok(!db.queries.some((q) => q.table === "import_jobs"));
  }
});

test("supported sources only: Twitch, Kick, Reddit, Vimeo and their subdomains", () => {
  assert.deepEqual([...hosts.SUPPORTED_IMPORT_HOSTS], ["twitch.tv", "kick.com", "reddit.com", "vimeo.com"]);
  for (const u of ["https://clips.twitch.tv/Abc", "https://www.twitch.tv/s/clip/Abc", "https://kick.com/s/clips/clip_1",
    "https://www.reddit.com/r/x/comments/1/y/", "https://old.reddit.com/r/x/comments/1/", "https://vimeo.com/1", "https://player.vimeo.com/video/1"]) {
    assert.equal(hosts.isSupportedImportUrl(u), true, u);
  }
  for (const u of ["https://example.com/video.mp4", "https://twitch.tv.evil.example/x", "https://nottwitch.tv/x",
    "ftp://vimeo.com/1", "not a url"]) {
    assert.equal(hosts.isSupportedImportUrl(u), false, u);
  }
});

test("a link to any other site is refused up front with the list of supported sites", async () => {
  for (const url of ["https://example.com/video.mp4", "https://streamable.com/abc"]) {
    const { res, body, db, route } = await postImport(url, []);
    assert.equal(res.status, 400, url);
    assert.deepEqual(body, { ok: false, error: hosts.UNSUPPORTED_IMPORT_MESSAGE });
    assert.match(body.error, /Twitch, Kick, Reddit and Vimeo/);
    assert.equal(route.requests.length, 0);
    assert.ok(!db.queries.some((q) => q.table === "import_jobs"));
  }
});

test("a blocked platform keeps its own message, not the generic one", async () => {
  const { body } = await postImport("https://youtu.be/abc", []);
  assert.equal(body.error, hosts.BLOCKED_IMPORT_MESSAGE);
});

test("a Twitch clip whose query mentions youtube.com is imported, and the workflow gets the job id only", async () => {
  let inputs;
  const { res } = await postImport("https://www.twitch.tv/s/clip/Abc?ref=youtube.com",
    [{ inspect: (u, o) => { assert.match(u.pathname, /import-clip\.yml\/dispatches$/); inputs = JSON.parse(o.body).inputs; }, status: 204 }]);
  assert.equal(res.status, 200);
  assert.deepEqual(inputs, { job_id: "job-1" });
});

test("a failed dispatch marks the job failed instead of leaving it pending", async () => {
  const { res, db } = await postImport("https://clips.twitch.tv/Abc", [{ status: 500, body: { message: "boom" } }]);
  assert.equal(res.status, 502);
  const failed = db.queries.find((q) => q.table === "import_jobs" && q.payload?.status === "failed");
  assert.equal(failed?.payload.error, "Couldn't start the import worker. Try again.");
});
