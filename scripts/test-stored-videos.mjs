// Run: node --test scripts/test-stored-videos.mjs
// The list of uploaded videos no waiting post uses, and deleting one from it.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { callRoute, loadTs, nextServer, teamAuthAs, UPLOAD_COLUMNS } from "./harness.mjs";
import { fakeSupabase } from "./fakeSupabase.mjs";

const require = createRequire(import.meta.url);
const React = require("react");
const plain = (v) => JSON.parse(JSON.stringify(v));
const video = (id, over = {}) => ({ id, user_id: "u", team_id: "t", bucket: "clips", file_path: `t/1700000000000-${id}.mp4`, file_size: 5_000_000, storage_deleted: false, created_at: "2026-12-20T10:00:00Z", render_status: null, ...over });

async function list({ uploads = [], posts = [], role = "member", breakTable } = {}) {
  const db = fakeSupabase({ uploads, scheduled_posts: posts.map(([upload_id, status], i) => ({ id: `p${i}`, upload_id, status })) },
    { columns: { uploads: UPLOAD_COLUMNS, scheduled_posts: ["id", "upload_id", "status"] } });
  const broken = new Proxy({}, { get: (_, p, self) => (p === "then" ? (r) => r({ data: null, error: { message: "timeout" } }) : () => self) });
  const client = { ...db.client, from: (t) => (t === breakTable ? broken : db.client.from(t)) };
  const route = loadTs("src/app/api/uploads/route.ts", { mocks: {
    "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: client }, "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role }),
  } });
  return callRoute(route.GET, {});
}

test("only the team's stored videos that no draft or waiting post uses are listed", async () => {
  const uploads = [video("free"), video("draft"), video("waiting"), video("processing"), video("failed"), video("out"), video("gone", { storage_deleted: true }), video("theirs", { team_id: "t2" })];
  const posts = [["draft", "draft"], ["waiting", "scheduled"], ["waiting", "posted"], ["processing", "ig_processing"], ["failed", "failed"], ["failed", "failed"], ["out", "posted"]];
  const { status, body } = await list({ uploads, posts });
  assert.equal(status, 200);
  assert.equal(body.has_any, true);
  assert.deepEqual(plain(body.videos.map((v) => [v.id, v.failed_posts])).sort(), [["failed", 2], ["free", 0], ["out", 0]]);
  assert.deepEqual(Object.keys(body.videos[0]).sort(), ["can_delete", "created_at", "failed_posts", "id", "name", "ready", "size"]);
});

test("a video only in use still counts as having one, and no videos is not an error", async () => {
  const used = await list({ uploads: [video("a")], posts: [["a", "scheduled"]] });
  assert.deepEqual(plain(used.body), { ok: true, has_any: true, videos: [] });
  assert.deepEqual(plain((await list()).body), { ok: true, has_any: false, videos: [] });
});

test("a failed read is an error, never an empty list", async () => {
  for (const breakTable of ["uploads", "scheduled_posts"]) {
    const { status, body } = await list({ uploads: [video("a")], breakTable });
    assert.equal(status, 500, breakTable);
    assert.equal(body.ok, false);
    assert.doesNotMatch(body.error, /timeout/);
  }
});

test("Delete is offered to the uploader, owners and admins; a video still being captioned can't be posted yet", async () => {
  const uploads = [video("mine"), video("other", { user_id: "u2" }), video("rendering", { render_status: "rendering" })];
  const can = async (role) => Object.fromEntries((await list({ uploads, role })).body.videos.map((v) => [v.id, v.can_delete]));
  assert.deepEqual(await can("member"), { mine: true, other: false, rendering: true });
  assert.deepEqual(await can("admin"), { mine: true, other: true, rendering: true });
  assert.equal((await list({ uploads })).body.videos.find((v) => v.id === "rendering").ready, false);
});

test("stored files get readable names", () => {
  const { videoName } = loadTs("src/lib/uploadList.ts");
  const id = "11111111-1111-4111-8111-111111111111";
  assert.equal(videoName("t/1766750000000-my_best_clip.mp4"), "my_best_clip.mp4");
  assert.equal(videoName(`t/ai_${id}_2.mp4`), "AI clip 3");
  assert.equal(videoName(`t/ai_burned_${id}.mp4`), "AI clip with captions");
  assert.equal(videoName(`t/${id}_vertical.mp4`), "Vertical (9:16) version");
  assert.equal(videoName(`t/overlay_burned_${id}.mp4`), "Video with captions or overlays");
  assert.equal(videoName(`t/${id}.mov`), "Imported video");
  assert.equal(videoName(null), "Video");
});

// ── The list on the Drafts page ──────────────────────────────────────────────

const components = (over = {}) => loadTs("src/components/uploads/StoredVideos.tsx", { mocks: {
  react: React, "react/jsx-runtime": require("react/jsx-runtime"),
  "next/link": { __esModule: true, default: ({ href, children }) => React.createElement("a", { href }, children) },
  "@phosphor-icons/react/dist/ssr": new Proxy({}, { get: () => () => null }),
  "@/app/login/supabaseClient": { supabase: {} },
  "@/components/Modal": { Modal: ({ children, labelledBy }) => React.createElement("dialog", { "aria-labelledby": labelledBy }, children) }, ...over,
} });
const item = (over = {}) => ({ id: "a", name: "my_clip.mp4", size: 5_000_000, created_at: "2026-12-20T10:00:00Z", failed_posts: 0, ready: true, can_delete: true, ...over });
const render = (over) => require("react-dom/server").renderToStaticMarkup(React.createElement(components().StoredVideosView, {
  videos: [item()], loadFailed: false, showAll: false, deletedName: null, asking: null, deleting: false, refusal: null,
  onReload() {}, onShowAll() {}, onAsk() {}, onCancel() {}, onDelete() {}, ...over,
}));

test("each video can be posted or deleted, by name", () => {
  const html = render();
  assert.match(html, /aria-label="Delete my_clip\.mp4"/);
  assert.match(html, /href="\/uploads\?uploadId=a"/);
  assert.doesNotMatch(render({ videos: [item({ can_delete: false, ready: false })] }), /Delete my_clip|uploadId/);
  assert.equal(render({ videos: [] }), "");
  assert.match(render({ videos: null, loadFailed: true }), /Couldn&#x27;t load.*Try again/);
});

test("the question names the file and says it can't be undone", () => {
  const html = render({ asking: item() });
  assert.match(html, /Delete this video\?.*my_clip\.mp4.*This can&#x27;t be undone/);
  assert.match(html, />Keep it<.*>Delete video</);
});

test("the server's refusal is shown as it is, without a second Delete button", () => {
  const message = "A post that hasn't gone out yet uses this video. Delete that post first, or wait until it's posted.";
  const html = render({ asking: item(), refusal: { message, needsConfirm: false } });
  assert.match(html, /wasn&#x27;t deleted/);
  assert.match(html, /A post that hasn&#x27;t gone out yet uses this video\. Delete that post first/);
  assert.doesNotMatch(html, />Delete (video|anyway)</);
  const failed = render({ asking: item(), refusal: { message: "A failed post uses this video. Without it you can't retry that post.", needsConfirm: true } });
  assert.match(failed, /can&#x27;t retry that post/);
  assert.match(failed, />Delete anyway</);
});

test("the refusal reaches the page from the real route, with the question it may ask", async () => {
  const ID = "11111111-1111-4111-8111-111111111111";
  for (const [status, needsConfirm, words] of [["scheduled", undefined, /hasn't gone out yet/], ["failed", true, /can't retry/]]) {
    const db = fakeSupabase({ uploads: [{ ...video(ID), render_started_at: null }], scheduled_posts: [{ id: "p", upload_id: ID, status }],
      vertical_conversions: [], overlay_burn_jobs: [], ai_clip_burn_jobs: [], ai_clip_jobs: [] }, { columns: { uploads: UPLOAD_COLUMNS } });
    const route = loadTs("src/app/api/uploads/[id]/route.ts", { mocks: {
      "next/server": nextServer, "@/lib/supabaseAdmin": { supabaseAdmin: db.client }, "@/lib/teamAuth": teamAuthAs({ teamId: "t", userId: "u", role: "member" }),
    } });
    const { sendAction } = loadTs("src/lib/postActions.ts", {
      fetch: (url, init) => route.DELETE(new Request(`https://clipdash.test${url}`, init), { params: { id: ID } }),
    });
    const result = await sendAction(async () => "tok", `/api/uploads/${ID}`, "DELETE");
    assert.equal(result.ok, false);
    assert.match(result.message, words);
    assert.equal(result.needsConfirm, needsConfirm);
  }
});
