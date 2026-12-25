// Run: node --test scripts/test-scheduled-edit.mjs
// Editing a scheduled post changes only what the user changed, on the platforms it belongs to.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";

const { publishedText, buildEditSections, buildEditPatches, textEditTookEffect } = loadTs("src/lib/scheduledEdit.ts");
const plain = (v) => JSON.parse(JSON.stringify(v));
const row = (id, provider, extra = {}) => ({ id, provider, title: "Clip", description: "Shared", ...extra });

test("same text everywhere: one set of boxes, and a change goes to every post", () => {
  const sections = buildEditSections([row("1", "youtube"), row("2", "instagram"), row("3", "bluesky")]);
  assert.equal(sections.length, 1);
  assert.deepEqual(plain(sections[0].ids), ["1", "2", "3"]);
  sections[0].title = "New";
  assert.deepEqual(plain(buildEditPatches(sections, null)), ["1", "2", "3"].map((id) => ({ id, patch: { title: "New" } })));
});

test("changing only the time never sends text", () => {
  const sections = buildEditSections([row("1", "youtube"), row("2", "tiktok", { description: "Own words" })]);
  const patches = plain(buildEditPatches(sections, "2027-01-01T10:00:00.000Z"));
  assert.deepEqual(patches, ["1", "2"].map((id) => ({ id, patch: { scheduled_for: "2027-01-01T10:00:00.000Z" } })));
});

test("different text: one set of boxes per platform, and only the edited one is sent", () => {
  const sections = buildEditSections([
    row("1", "youtube"),
    row("2", "tiktok", { description: "Own words", tiktok_settings: { description_override: "Own words" } }),
    row("3", "tiktok", { description: "Own words", tiktok_settings: { description_override: "Own words" } }),
  ]);
  assert.deepEqual(plain(sections.map((s) => [s.providers, s.ids])), [[["youtube"], ["1"]], [["tiktok"], ["2", "3"]]]);
  sections[1].description = "Better words";
  assert.deepEqual(plain(buildEditPatches(sections, null)), ["2", "3"].map((id) => ({ id, patch: { description: "Better words" } })));
});

test("nothing changed: nothing sent; a cleared box is sent as empty text", () => {
  const sections = buildEditSections([row("1", "youtube")]);
  assert.deepEqual(plain(buildEditPatches(sections, null)), []);
  sections[0].description = "";
  assert.deepEqual(plain(buildEditPatches(sections, null)), [{ id: "1", patch: { description: "" } }]);
});

test("shows the text that will be published: saved captions and text posts included", () => {
  assert.deepEqual(plain(publishedText(row("1", "facebook", { facebook_settings: { title_override: "FB", description_override: "FB text" } }))), { title: "FB", description: "FB text" });
  // On X a saved caption is the whole post.
  assert.deepEqual(plain(publishedText(row("1", "x", { x_settings: { description_override: "tweet" } }))), { title: null, description: "tweet" });
  // YouTube and Instagram publish the row's own text.
  assert.deepEqual(plain(publishedText(row("1", "youtube", { youtube_settings: { description_override: "ignored" } }))), { title: "Clip", description: "Shared" });
  assert.deepEqual(plain(publishedText({ id: "1", provider: "x", title: "", description: "", post_type: "text", text_post_content: { body: "Hello" } })), { title: null, description: "Hello" });
});

test("a post without a title is one set of boxes, though TikTok stores no placeholder", () => {
  const sections = buildEditSections([row("1", "tiktok", { title: "" }), row("2", "youtube", { title: "Untitled Clip" })]);
  assert.equal(sections.length, 1);
  assert.equal(sections[0].title, "Untitled Clip");
});

test("a saved row that would still publish the old text is reported", () => {
  const patch = { description: "New" };
  assert.equal(textEditTookEffect(patch, row("1", "tiktok", { description: "New", tiktok_settings: { description_override: "Old" } })), false);
  assert.equal(textEditTookEffect(patch, row("1", "tiktok", { description: "New", tiktok_settings: { description_override: "New" } })), true);
  assert.equal(textEditTookEffect(patch, row("1", "youtube", { description: "New" })), true);
  assert.equal(textEditTookEffect(patch, { id: "1", provider: "x", post_type: "text", description: "New", text_post_content: { body: "Old" } }), false);
  assert.equal(textEditTookEffect({ scheduled_for: "2027-01-01T10:00:00.000Z" }, row("1", "youtube")), true);
});
