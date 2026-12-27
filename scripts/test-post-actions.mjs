// Run: node --test scripts/test-post-actions.mjs
// Cancel, reschedule, retry and edit report what the server answered, post by post.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadTs, root } from "./harness.mjs";

const answers = (reply) => loadTs("src/lib/postActions.ts", { fetch: async (url, options) => reply(url, options) });
const token = async () => "t1";
const json = (status, body) => Response.json(body, { status });

test("a refused request is an error with the server's reason", async () => {
  const { sendAction } = answers(() => json(400, { ok: false, error: "Pick a time in the future." }));
  assert.deepEqual({ ...(await sendAction(token, "/x", "PATCH", {})) }, { ok: false, message: "Pick a time in the future." });
});

test("an answer of ok:false is an error even with status 200", async () => {
  const { sendAction } = answers(() => json(200, { ok: false, error: "Nothing was changed." }));
  assert.equal((await sendAction(token, "/x", "PATCH", {})).ok, false);
});

test("sign-in, conflict, code-only and network problems get readable messages", async () => {
  const lib = answers(() => { throw new Error("offline"); });
  assert.equal((await lib.sendAction(token, "/x", "DELETE")).message, lib.OFFLINE_MESSAGE);
  assert.equal((await lib.sendAction(async () => null, "/x", "DELETE")).message, lib.SIGNED_OUT_MESSAGE);
  assert.equal(lib.actionErrorMessage(401, "Invalid token"), lib.SIGNED_OUT_MESSAGE);
  assert.match(lib.actionErrorMessage(409, "not_scheduled"), /no longer waiting/);
  assert.match(lib.actionErrorMessage(500, "some_code"), /Something went wrong/);
  assert.match(lib.actionErrorMessage(500, undefined), /Something went wrong/);
});

test("each request carries a token asked for at that moment", async () => {
  const seen = [];
  const { sendAction } = answers((_url, options) => (seen.push(options.headers.Authorization), json(200, { ok: true })));
  let n = 0;
  const fresh = async () => `t${++n}`;
  await sendAction(fresh, "/x", "DELETE");
  await sendAction(fresh, "/x", "DELETE");
  assert.deepEqual(seen, ["Bearer t1", "Bearer t2"]);
});

test("per-post results keep what worked apart from what did not", async () => {
  const { runPerPost, describeFailures } = answers(() => json(200, {}));
  const result = await runPerPost(["a", "b", "c"], async (id) => (id === "b" ? { ok: false, message: "Too late." } : { ok: true, body: null }));
  assert.deepEqual([...result.done], ["a", "c"]);
  assert.deepEqual([...result.failed.map((f) => f.id)], ["b"]);
  const names = { a: "YouTube", b: "TikTok", c: "X" };
  assert.equal(describeFailures(result.failed, (id) => names[id]), "TikTok: Too late.");
  assert.equal(describeFailures([{ id: "a", message: "No." }, { id: "b", message: "No." }], (id) => names[id]), "YouTube, TikTok: No.");
  assert.equal(describeFailures([{ id: "a", message: "One." }, { id: "b", message: "Two." }], (id) => names[id]), "YouTube: One. TikTok: Two.");
});

test("a retry that only checks on the upload shows as processing, not as waiting to post", async () => {
  const { retryPosts } = answers((url) => json(200, url.includes("/b/") ? { ok: true, rechecking: true } : { ok: true }));
  const result = await retryPosts(token, ["a", "b"]);
  assert.deepEqual([...result.done], ["a", "b"]);
  assert.equal(result.statusOf("a"), "scheduled");
  assert.equal(result.statusOf("b"), "ig_processing");
});

/** a goes through, b may be live and needs a yes, c is refused for another reason. */
function retryServer() {
  const sent = [];
  const lib = answers((url, options) => {
    const id = url.split("/")[3];
    sent.push(options.body ? `${id} ${options.body}` : id);
    if (id === "a" || options.body) return json(200, { ok: true });
    return id === "c" ? json(409, { ok: false, error: "Only failed posts can be retried", code: "not_failed" })
      : json(409, { ok: false, error: "This post may already be on X.", code: "needs_confirm" });
  });
  return { sent, retry: async (ids, ask) => { const r = await lib.retryPosts(token, ids, ask); return { done: [...r.done], failed: [...r.failed].map((f) => ({ ...f })) }; } };
}

test("a post that may already be live is a failure with the server's reason, unless the page asks about it", async () => {
  const { sent, retry } = retryServer();
  assert.deepEqual(await retry(["a", "b"]), { done: ["a"], failed: [{ id: "b", message: "This post may already be on X." }] });
  assert.deepEqual(sent, ["a", "b"]);
});

test("a page that asks: the others are sent first, then each such post is asked about and only a yes sends it", async () => {
  const { sent, retry } = retryServer();
  const asked = [];
  const r = await retry(["a", "b", "b2", "c"], (id) => { asked.push([id, sent.length]); return id === "b"; });
  assert.deepEqual(asked, [["b", 4], ["b2", 5]]);
  assert.deepEqual(sent, ["a", "b", "b2", "c", 'b {"confirm":true}']);
  assert.deepEqual(r, { done: ["a", "b"], failed: [{ id: "c", message: "Only failed posts can be retried" }] });
});

test("every page that retries posts asks about the ones that may be live", () => {
  assert.match(answers(() => null).mayBeLiveQuestion("X"), /already there.*posted twice/s);
  const pages = fs.readdirSync(path.join(root, "src/app"), { recursive: true }).map((f) => path.join(root, "src/app", String(f)))
    .filter((f) => f.endsWith(".tsx") && /\bretryPosts\(/.test(fs.readFileSync(f, "utf8")));
  assert.equal(pages.length, 2);
  for (const f of pages) assert.match(fs.readFileSync(f, "utf8"), /retryPosts\(getToken, \w+, .*confirm\(mayBeLiveQuestion\(nameOf\(id\)\)\)\)/, f);
});
