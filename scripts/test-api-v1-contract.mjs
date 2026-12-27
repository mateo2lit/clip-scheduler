// Run: node --test scripts/test-api-v1-contract.mjs
// The public contract of /api/v1 as settled before anyone depends on it: unsupported methods, a "+"
// in a query timestamp, numbers in messages taken from the constants, one uuid check, render state
// of an upload, and what "truncated" means for a LinkedIn caption stored in the title.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root, loadTs, callRoute } from "./harness.mjs";
import { makeDb, loadService, testActor, plain, T, U, A, UP, NOW, HOUR, iso, id, ENV } from "./apiFixtures.mjs";

const actorMock = { "@/lib/auth/actor": { resolveActor: async () => testActor(), actorKey: (a) => `key:${a.keyId}`, requestMeta: () => ({ ip: null, userAgent: null, requestId: "r" }) } };
const route = (rel, db, env = ENV) => loadService(rel, db, { mocks: actorMock, env });

// ── E7: 405 ──

test("an unsupported method gets the JSON envelope: 405 method_not_allowed, X-Request-Id and Allow", async () => {
  const db = makeDb();
  const me = route("src/app/api/v1/me/route.ts", db);
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const res = await callRoute(me[method], { method, url: "https://clipdash.test/api/v1/me" });
    assert.deepEqual([res.status, res.body.ok, res.body.error.code], [405, false, "method_not_allowed"], method);
    assert.ok(res.headers.get("x-request-id"), method);
    assert.equal(res.headers.get("allow"), "GET");
    assert.match(res.body.error.message, new RegExp(`${method} is not supported.*GET`));
  }
  const post = route("src/app/api/v1/posts/[id]/route.ts", db);
  const res = await callRoute(post.POST, { method: "POST", url: `https://clipdash.test/api/v1/posts/${id(1)}`, params: { id: id(1) } });
  assert.deepEqual([res.status, res.body.error.code, res.headers.get("allow")], [405, "method_not_allowed", "GET, PATCH, DELETE"]);
  // While no team has API access, nothing new answers, not even this.
  const off = route("src/app/api/v1/me/route.ts", db, { ...ENV, API_ACCESS_TEAM_IDS: "" });
  assert.equal((await callRoute(off.PUT, { method: "PUT" })).body.error.code, "api_access_disabled");
});

test("every v1 route file answers every method: its own, or 405", () => {
  const dir = path.join(root, "src/app/api/v1");
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else if (e.name === "route.ts") files.push(path.join(d, e.name)); } };
  walk(dir);
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    for (const m of ["GET", "POST", "PUT", "PATCH", "DELETE"]) assert.match(src, new RegExp(`export const ${m}\\b`), `${path.relative(root, f)} ${m}`);
  }
});

// ── E8: a "+" in a query timestamp ──

test("since with an unencoded + offset (it arrives as a space) is read as +hh:mm", async () => {
  const row = (n, createdAt) => ({ id: id(4100 + n), group_id: id(4190), team_id: T.team, user_id: U.me, upload_id: UP.ready, provider: "bluesky",
    platform_account_id: A.bsky, status: "scheduled", title: "", description: "d", privacy_status: null, scheduled_for: iso(NOW + HOUR),
    needs_choices: [], source: "api", created_at: createdAt });
  const db = makeDb({ scheduled_posts: [row(1, iso(NOW - 2 * HOUR)), row(2, iso(NOW - 30 * 60_000))] });
  const posts = route("src/app/api/v1/posts/route.ts", db);
  const at = new Date(NOW - HOUR).toISOString().slice(0, 19); // 11:00:00 UTC
  for (const since of [`${at}+00:00`, `${at.replace("T11", "T12")}+01:00`, `${at}.000+00:00`]) {
    const res = await callRoute(posts.GET, { url: `https://clipdash.test/api/v1/posts?since=${since}` });
    assert.equal(res.status, 200, `${since}: ${JSON.stringify(res.body)}`);
    assert.deepEqual(res.body.data.posts.map((p) => p.id), [id(4102)], since);
  }
  const minus = await callRoute(posts.GET, { url: `https://clipdash.test/api/v1/posts?since=${at.replace("T11", "T06")}-05:00` });
  assert.deepEqual(minus.body.data.posts.map((p) => p.id), [id(4102)]);
  // A space anywhere else is still refused.
  const bad = await callRoute(posts.GET, { url: "https://clipdash.test/api/v1/posts?since=yesterday+00:00" });
  assert.equal(bad.status, 400);
});

// ── E9: numbers in messages come from the constants ──

test("messages take their numbers from details: upload size, link window, pending days, the team's YouTube limit", async () => {
  const { ApiError } = loadTs("src/lib/apiV1/errors.ts");
  assert.match(new ApiError("upload_too_large", { size_mb: 3000, max_mb: 512 }).message, /largest upload allowed is 512 MB/);
  assert.match(new ApiError("drop_link_expired", { hours: 3 }).message, /links last 3 hours/);
  assert.match(new ApiError("post_not_found", { post_id: "p", pending_days: 9 }).message, /after 9 days without approval/);
  assert.match(new ApiError("group_not_found", { group_id: "g", pending_days: 9 }).message, /after 9 days without approval/);
  const guard = new ApiError("cap_reached", { scope: "team_youtube", platform: "YouTube", limit: 7, day: "2026-12-30" }).message;
  assert.match(guard, /over 7 YouTube posts made through AI apps or the API for 2026-12-30 \(Pacific time\)/);
  assert.doesNotMatch(guard, /today|tomorrow/i);

  // And the services pass the constants.
  const limits = loadService("src/lib/services/limits.ts", makeDb());
  const tickets = loadService("src/lib/services/uploadTickets.ts", makeDb());
  await assert.rejects(tickets.createUploadTicket(testActor(), { filename: "a.mp4", size_bytes: limits.MAX_UPLOAD_BYTES + 1, content_type: "video/mp4" }),
    (e) => e.code === "upload_too_large" && e.details.max_mb === 1024 && /1024 MB/.test(e.message));
  const posts = loadService("src/lib/services/posts.ts", makeDb());
  await assert.rejects(posts.getPost(testActor(), id(4999)), (e) => e.details.pending_days === limits.PENDING_APPROVAL_DAYS && /7 days/.test(e.message));
  await assert.rejects(posts.getPostGroup(testActor(), id(4999)), (e) => e.details.pending_days === limits.PENDING_APPROVAL_DAYS);
  const yt = Array.from({ length: 5 }, (_, n) => ({ id: id(4200 + n), team_id: T.team, provider: "youtube", source: "api", status: "scheduled", scheduled_for: iso(NOW) }));
  await assert.rejects(loadService("src/lib/services/limits.ts", makeDb({ scheduled_posts: yt })).checkYouTubeLimits(T.team, [new Date(NOW)], { drafts: true }),
    (e) => e.details.limit === limits.YOUTUBE_DAILY_LIMITS.connector_team && e.details.day === "2026-12-09");
});

// ── E11: one uuid check; platform names pinned; retry without an upload ──

test("one exported isUuid, used by every service that checks ids", () => {
  const { isUuid } = loadTs("src/lib/apiV1/parse.ts");
  assert.equal(isUuid(id(1)), true);
  assert.equal(isUuid("not-a-uuid"), false);
  assert.equal(isUuid(42), false);
  for (const f of ["src/lib/services/posts.ts", "src/lib/services/uploadTickets.ts", "src/lib/services/apiKeys.ts", "src/lib/services/approvals.ts", "src/lib/pinterestBoardLookup.ts"]) {
    const src = fs.readFileSync(path.join(root, f), "utf8");
    assert.match(src, /import \{[^}]*\bisUuid\b[^}]*\} from "@\/lib\/apiV1\/parse";/, f);
    assert.doesNotMatch(src, /const (isUuid|UUID)\s*=/, f);
  }
});

test("the setup snippets' platform names are the API's labels (and the module stays import-free)", () => {
  const { PLATFORM_NAMES } = loadTs("src/lib/apiSetupSnippets.ts");
  const { PLATFORM_LABELS } = loadTs("src/lib/apiV1/schemas.ts");
  assert.deepEqual(plain(PLATFORM_NAMES), plain(PLATFORM_LABELS));
  assert.doesNotMatch(fs.readFileSync(path.join(root, "src/lib/apiSetupSnippets.ts"), "utf8"), /^import (?!type )/m);
});

test("retrying a failed post whose upload id is gone says the video is gone, without 'upload null'", async () => {
  const row = { id: id(4300), group_id: id(4301), team_id: T.team, user_id: U.me, upload_id: null, provider: "bluesky", platform_account_id: A.bsky,
    status: "failed", title: "", description: "d", privacy_status: null, scheduled_for: iso(NOW - HOUR), needs_choices: [], source: "api", created_at: iso(NOW - 2 * HOUR) };
  const posts = loadService("src/lib/services/posts.ts", makeDb({ scheduled_posts: [row] }));
  await assert.rejects(posts.retryPost(testActor(), id(4300)), (e) => e.code === "upload_deleted" && !/null/.test(e.message) && /no longer/.test(e.message));
});

// ── E12: a render stuck past the worker's own limit ──

test("an upload rendering for more than 20 minutes is reported as failed, with a pointer to Retry in Clip Dash", async () => {
  const at = (minutes) => makeDb({ uploads: [{ id: id(4400), team_id: T.team, user_id: U.me, bucket: "clips", file_path: "t/r.mp4", file_size: 9,
    storage_deleted: false, render_status: "rendering", render_started_at: iso(NOW - minutes * 60_000), created_at: iso(NOW - HOUR) }] });
  const posts = (db) => loadService("src/lib/services/posts.ts", db);
  await assert.rejects(posts(at(5)).usableUpload(T.team, id(4400)), (e) => e.code === "upload_not_ready" && e.details.status === "rendering");
  await assert.rejects(posts(at(21)).usableUpload(T.team, id(4400)), (e) => e.code === "upload_deleted" && e.details.status === "render_failed"
    && /retried in Clip Dash/.test(e.message));
});

// ── E13: LinkedIn caption stored in the title ──

test("LinkedIn: a caption stored in the title is not 'truncated' by the 200-character video title cut", () => {
  const { publishedText } = loadTs("src/lib/services/postPreview.ts");
  const long = "a".repeat(250);
  const inTitle = plain(publishedText({ provider: "linkedin", title: long, description: "", settings: null }));
  assert.deepEqual([inTitle.caption, inTitle.truncated], [long, false]);
  // The post text itself cut at 3000: truncated.
  assert.equal(plain(publishedText({ provider: "linkedin", title: "b".repeat(3100), description: "", settings: null })).truncated, true);
  // A real title over 200 with a caption: the video title is cut, as before.
  assert.equal(plain(publishedText({ provider: "linkedin", title: long, description: "text", settings: null })).truncated, true);
});
