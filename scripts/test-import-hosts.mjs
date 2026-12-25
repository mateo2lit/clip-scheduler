// Run: node --test scripts/test-import-hosts.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as hosts from "../src/lib/blockedImportHosts.ts";
import * as activeJobs from "../src/lib/activeJobs.ts";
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
  const signed = [];
  const route = loadModule("src/app/api/imports/route.ts", {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }),
    "@/lib/storageLimits": { storageLimitBytes: () => 1e12 },
    "@/lib/kickProxySignature": { signKickVideoProxyUrl: (site, cdn) => (signed.push(cdn), `signed:${cdn}`) },
    "@/lib/blockedImportHosts": hosts, "@/lib/activeJobs": activeJobs,
  }, { env: { GITHUB_PAT: "pat", GITHUB_REPO: "owner/repo", WORKER_SECRET: "ws-value" }, network });
  const res = await route.exports.POST(new Request("https://clipdash.test/api/imports", { method: "POST", body: JSON.stringify({ url }) }));
  return { res, body: await res.json(), db, route, signed };
}

const inserted = (db, table) => db.queries.filter((q) => q.table === table && q.ops.includes("insert")).map((q) => ({ ...q.payload }));
const dispatchOk = { inspect: (u) => assert.match(u.pathname, /import-clip\.yml\/dispatches$/), status: 204 };
const kickProxyAnswer = (clip_url) => ({
  inspect: (u, o) => {
    assert.equal(u.pathname, "/api/kick-proxy");
    // The secret travels in a header, never in the link (links end up in request logs).
    assert.equal(new Headers(o.headers).get("authorization"), "Bearer ws-value");
    assert.equal(u.searchParams.has("token"), false);
    assert.ok(!u.href.includes("ws-value"));
  },
  body: { ok: true, clip_url, title: "Big play", duration: 42 },
});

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

test("the source platform comes from the link's host, never from text elsewhere in it", () => {
  const cases = {
    "https://clips.twitch.tv/Abc": "twitch", "https://www.twitch.tv/videos/1?ref=kick.com": "twitch",
    "https://kick.com/s/clips/clip_1": "kick", "https://KICK.COM./s/clips/clip_1": "kick",
    "https://www.reddit.com/r/x/comments/1/?ref=kick.com/clips/abc": "reddit", "https://www.reddit.com/r/x?ref=youtube.com": "reddit",
    "https://player.vimeo.com/video/1?from=kick.com": "vimeo",
    "https://kick.com.evil.example/clips/1": null, "https://example.com/kick.com/clips/1": null, "ftp://kick.com/clips/1": null, "nope": null,
  };
  for (const [u, platform] of Object.entries(cases)) assert.equal(hosts.importSourcePlatform(u), platform, u);
});

test("a Kick media link must be https on Kick's own CDN and not on a blocked host", () => {
  assert.deepEqual([...hosts.KICK_MEDIA_HOSTS], ["clips.kick.com"]);
  for (const u of ["https://clips.kick.com/clip_1/video.mp4", "https://CLIPS.KICK.COM./clip_1/playlist.m3u8"]) {
    assert.equal(hosts.isKickMediaUrl(u), true, u);
  }
  for (const u of ["http://clips.kick.com/clip_1/video.mp4", "https://www.youtube.com/clip.mp4", "https://evil.example/clip.mp4",
    "https://clips.kick.com.evil.example/v.mp4", "https://kick.com/clip.mp4", "https://clips.kick.example/v.mp4", "not a url"]) {
    assert.equal(hosts.isKickMediaUrl(u), false, u);
  }
});

test("a Reddit link that mentions kick.com or youtube.com is stored as reddit and never calls kick-proxy", async () => {
  for (const url of ["https://www.reddit.com/r/x/comments/1/?ref=kick.com/clips/abc", "https://www.reddit.com/r/x/comments/1/?ref=youtube.com"]) {
    const { res, db, route, signed } = await postImport(url, [dispatchOk]);
    assert.equal(res.status, 200, url);
    assert.equal(route.requests.length, 1, "only the workflow dispatch");
    assert.equal(inserted(db, "import_jobs")[0].source_platform, "reddit");
    assert.equal(inserted(db, "import_job_secrets").length, 0);
    assert.equal(signed.length, 0);
  }
});

test("a real kick.com clip still takes the Kick path and stores the CDN link as the secret", async () => {
  const hls = "https://clips.kick.com/clip_01ABC/playlist.m3u8";
  const { res, db, route } = await postImport("https://kick.com/streamer/clips/clip_01ABC", [kickProxyAnswer(hls), dispatchOk]);
  assert.equal(res.status, 200);
  assert.equal(route.requests[0].url.pathname, "/api/kick-proxy");
  assert.equal(inserted(db, "import_jobs")[0].source_platform, "kick");
  assert.deepEqual(inserted(db, "import_job_secrets"), [{ job_id: "job-1", secret: hls }]);
});

test("a Kick MP4 on Kick's CDN is signed and stored", async () => {
  const mp4 = "https://clips.kick.com/clip_01ABC/video.mp4";
  const { res, db, signed } = await postImport("https://kick.com/streamer/clips/clip_01ABC", [kickProxyAnswer(mp4), dispatchOk]);
  assert.equal(res.status, 200);
  assert.deepEqual(signed, [mp4]);
  assert.deepEqual(inserted(db, "import_job_secrets"), [{ job_id: "job-1", secret: `signed:${mp4}` }]);
});

test("a kick-proxy result on a blocked, unlisted or plain-http host is refused: nothing signed, stored or dispatched", async () => {
  for (const cdn of ["https://www.youtube.com/watch.mp4", "https://evil.example/clip.mp4",
    "https://evil.example/clip/playlist.m3u8", "http://clips.kick.com/clip_01ABC/video.mp4"]) {
    const { res, body, db, route, signed } = await postImport("https://kick.com/streamer/clips/clip_01ABC", [kickProxyAnswer(cdn)]);
    assert.equal(res.status, 502, cdn);
    assert.equal(body.ok, false);
    assert.match(body.error, /Could not fetch Kick clip info/);
    assert.equal(route.requests.length, 1, "kick-proxy only, no dispatch");
    assert.equal(signed.length, 0);
    assert.equal(inserted(db, "import_job_secrets").length, 0);
    assert.equal(inserted(db, "import_jobs").length, 0);
  }
});

test("the stored link is the normalised href, so the runner's parser sees the same host", async () => {
  const { res, db } = await postImport("https://twitch.tv\\@youtube.com/watch?v=1", [dispatchOk]);
  assert.equal(res.status, 200);
  const job = inserted(db, "import_jobs")[0];
  assert.equal(job.url, "https://twitch.tv/@youtube.com/watch?v=1");
  assert.equal(job.source_platform, "twitch");
});

test("an http link on a supported site is upgraded to https before it is checked and stored", async () => {
  const cases = {
    "http://clips.twitch.tv/Abc": ["https://clips.twitch.tv/Abc", "twitch"],
    "HTTP://www.reddit.com/r/x/comments/1/y/": ["https://www.reddit.com/r/x/comments/1/y/", "reddit"],
    "http://vimeo.com:80/1": ["https://vimeo.com/1", "vimeo"],
  };
  for (const [url, [stored, platform]] of Object.entries(cases)) {
    const { res, body, db } = await postImport(url, [dispatchOk]);
    assert.equal(res.status, 200, url);
    assert.equal(body.platform, platform);
    assert.deepEqual(inserted(db, "import_jobs").map((j) => [j.url, j.source_platform]), [[stored, platform]], url);
  }
});

test("an http Kick link is looked up and stored as https", async () => {
  const hls = "https://clips.kick.com/clip_01ABC/playlist.m3u8";
  let lookedUp;
  const { res, db } = await postImport("http://kick.com/streamer/clips/clip_01ABC", [
    { ...kickProxyAnswer(hls), inspect: (u, o) => { kickProxyAnswer(hls).inspect(u, o); lookedUp = u.searchParams.get("url"); } },
    dispatchOk,
  ]);
  assert.equal(res.status, 200);
  assert.equal(lookedUp, "https://kick.com/streamer/clips/clip_01ABC");
  assert.equal(inserted(db, "import_jobs")[0].url, "https://kick.com/streamer/clips/clip_01ABC");
});

test("an http link on a blocked site keeps the blocked message, and other schemes are still refused", async () => {
  const blocked = await postImport("http://youtu.be/abc", []);
  assert.deepEqual(blocked.body, { ok: false, error: hosts.BLOCKED_IMPORT_MESSAGE });
  for (const url of ["ftp://vimeo.com/1", "file:///etc/passwd", "javascript:alert(1)", "ws://kick.com/clips/1"]) {
    const { res, body, db, route } = await postImport(url, []);
    assert.equal(res.status, 400, url);
    assert.deepEqual(body, { ok: false, error: hosts.UNSUPPORTED_IMPORT_MESSAGE }, url);
    assert.equal(route.requests.length, 0);
    assert.ok(!db.queries.some((q) => q.table === "import_jobs"));
  }
});

test("a failed dispatch marks the job failed instead of leaving it pending", async () => {
  const { res, db } = await postImport("https://clips.twitch.tv/Abc", [{ status: 500, body: { message: "boom" } }]);
  assert.equal(res.status, 502);
  const failed = db.queries.find((q) => q.table === "import_jobs" && q.payload?.status === "failed");
  assert.equal(failed?.payload.error, "Couldn't start the import worker. Try again.");
});
