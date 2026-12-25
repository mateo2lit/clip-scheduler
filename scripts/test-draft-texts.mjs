// Run: node --test scripts/test-draft-texts.mjs
// Saving a draft and opening it again keeps the shared caption, each platform's own caption and the hashtags.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";
import { resolvePlatformSettings } from "../src/lib/scheduledPostSettings.ts";

const { attachDraftBase, restoreDraftTexts } = loadTs("src/lib/draftTexts.ts");
const { withHashtags, UNTITLED } = loadTs("src/lib/captionText.ts");
const plain = (v) => JSON.parse(JSON.stringify(v));

/** What the page and the create route store for one video draft row. */
function savedRow(provider, form, { withBase = true } = {}) {
  const custom = form.descriptionOverrides[provider];
  const customTitle = form.titleOverrides[provider];
  const body = {
    provider,
    title: customTitle || form.title || null,
    description: withHashtags(custom || form.description, form.hashtags) || null,
    [`${provider}_settings`]: {
      title_override: customTitle,
      description_override: custom ? withHashtags(custom, form.hashtags) : undefined,
    },
  };
  if (withBase) attachDraftBase(body, { title: form.title, description: form.description, hashtags: form.hashtags });
  const settings = resolvePlatformSettings(provider, body);
  return plain({
    provider,
    title: body.title ?? (provider === "tiktok" ? "" : UNTITLED),
    description: body.description ?? "",
    [settings.column]: settings.value,
  });
}

const form = {
  title: "My clip",
  description: "Shared text",
  hashtags: ["gaming", "gta 6"],
  titleOverrides: { youtube: "Title for YouTube" },
  descriptionOverrides: { x: "Short one", youtube: "Long description" },
};

test("a draft comes back exactly as it was written, in any row order", () => {
  const rows = ["x", "youtube", "youtube", "tiktok"].map((p) => savedRow(p, form));
  assert.deepEqual(plain(restoreDraftTexts(rows)), form);
  assert.deepEqual(plain(restoreDraftTexts([...rows].reverse())), form);
});

test("the shared caption survives even when every platform has its own", () => {
  const all = { ...form, titleOverrides: {}, descriptionOverrides: { x: "Short one" } };
  assert.deepEqual(plain(restoreDraftTexts([savedRow("x", all)])), all);
});

test("saving, opening and saving again changes nothing", () => {
  const once = ["x", "youtube", "tiktok"].map((p) => savedRow(p, form));
  const twice = ["x", "youtube", "tiktok"].map((p) => savedRow(p, plain(restoreDraftTexts(once))));
  assert.deepEqual(twice, once);
});

test("drafts saved without the shared caption use a row that has no caption of its own", () => {
  const tagged = { ...form, hashtags: ["gaming", "gta6"] };
  const rows = ["x", "youtube", "tiktok"].map((p) => savedRow(p, tagged, { withBase: false }));
  assert.deepEqual(plain(restoreDraftTexts(rows)), tagged);
});

test("an empty title isn't shown as the placeholder the server stores", () => {
  const untitled = { ...form, title: "", titleOverrides: {}, descriptionOverrides: {} };
  const restored = restoreDraftTexts(["youtube", "tiktok"].map((p) => savedRow(p, untitled, { withBase: false })).map((r) => ({ ...r, description: "Shared text" })));
  assert.equal(restored.title, "");
  assert.deepEqual(plain(restored.titleOverrides), {});
});

test("text posts keep their shared text, per-platform text and hashtags", () => {
  const rows = ["linkedin", "bluesky"].map((provider) => {
    const body = {
      provider, post_type: "text", title: "", description: "",
      text_post_content: { body: provider === "bluesky" ? "Short" : "Shared #tagline", hashtags: ["news"] },
    };
    attachDraftBase(body, { title: "", description: "Shared #tagline", hashtags: ["news"] });
    return plain(body);
  });
  for (const list of [rows, rows.map((r) => ({ ...r, text_post_content: { ...r.text_post_content, draft_base: undefined } }))]) {
    const restored = restoreDraftTexts(list);
    assert.equal(restored.description, "Shared #tagline");
    assert.deepEqual(plain(restored.hashtags), ["news"]);
    assert.deepEqual(plain(restored.descriptionOverrides), { bluesky: "Short" });
  }
});
