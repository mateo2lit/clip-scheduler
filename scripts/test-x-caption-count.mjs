// Run: node --test scripts/test-x-caption-count.mjs
// X counts characters its own way (https://docs.x.com/fundamentals/counting-characters):
// most Latin text 1, Chinese, Japanese, Korean and emoji 2, and every link 23.
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";

const { xWeightedLength: count, shortenForX, X_CAPTION_LIMIT } = loadTs("src/lib/captionText.ts");

test("the examples on X's page count as it says", () => {
  assert.equal(count("Hello, world! 👋"), 16, "Implementation");
  for (const e of ["👾", "🙋🏽", "👨‍🎤", "👨‍👩‍👧‍👦"]) assert.equal(count(e), 2, `Emoji counting: ${e}`);
  for (const url of ["https://example.com", "https://example.com/very/long/path"]) assert.equal(count(url), 23, `URL handling: ${url}`);
  assert.equal("café".normalize("NFD").length, 5);
  for (const form of ["NFC", "NFD"]) assert.equal(count("café".normalize(form)), 4, `Text encoding: ${form}`);
  assert.equal(count("#clip @me"), 9, "Special cases: hashtags and added mentions count normally");
  // Character weights: the most of each kind that fits in one post.
  for (const [ch, max] of [["a", 280], ["👾", 140], ["字", 140]]) {
    assert.equal(count(ch.repeat(max)), X_CAPTION_LIMIT);
    assert.equal(shortenForX(ch.repeat(max + 1)), ch.repeat(max));
  }
});

test("plain Latin text counts 1 per character, accents and punctuation included", () => {
  assert.equal(count(""), 0);
  assert.equal(count("Hello, world!\n#fun"), 18);
  assert.equal(count("café"), 4);
  assert.equal(count("cafe\u0301"), 4, "counted after Unicode normalization");
  assert.equal(count("“quoted” – text"), 15);
  assert.equal(count("Привет"), 6);
  assert.equal(count("© 2026"), 6);
});

test("Chinese, Japanese and Korean count 2 per character", () => {
  assert.equal(count("日本語"), 6);
  assert.equal(count("한국어"), 6);
  assert.equal(count("あ".repeat(200)), 400);
  assert.equal(count("wait…"), 6, "the single-character ellipsis is outside the ranges that count 1");
});

test("an emoji counts 2, however many code points it is made of", () => {
  for (const e of ["😀", "❤️", "👍🏽", "👨‍👩‍👧‍👦", "🇯🇵", "1️⃣", "🏴‍☠️"]) assert.equal(count(e), 2, e);
  assert.equal(count("ab😀😀"), 6);
});

test("a link counts 23, whatever its length", () => {
  const long = `https://example.com/${"a".repeat(300)}?x=1&y=2#top`;
  assert.equal(count(long), 23);
  assert.equal(count("https://t.co/a"), 23);
  assert.equal(count(`see ${long} and http://a.io`), 4 + 23 + 5 + 23);
  assert.equal(count("(see https://example.com/a)."), 5 + 23 + 2, "closing punctuation is not part of the link");
  assert.equal(count("example.com/x"), 23, "links work without https too");
  assert.equal(count("https://example.com/a日本"), 23 + 4, "a link ends where Japanese text starts");
  assert.equal(count("https://example.com日本"), 23 + 4);
});

test("text that only looks like a link is counted as text", () => {
  for (const t of ["e.g. this", "v1.2.3", "me@example.com", "Next.js", "clip.mp4", "done.Then", "https://"]) assert.equal(count(t), t.length, t);
});

test("shortening keeps links and emoji whole", () => {
  assert.equal(X_CAPTION_LIMIT, 280);
  const fits = `${"a".repeat(256)} https://example.com/${"b".repeat(100)}`;
  assert.equal(count(fits), 280);
  assert.equal(shortenForX(fits), fits, "longer than 280 raw characters, but X accepts it");
  assert.equal(shortenForX(`${"a".repeat(257)} https://example.com/b`), "a".repeat(257));
  assert.equal(shortenForX(`${"a".repeat(279)}😀`), "a".repeat(279));
  const japanese = shortenForX("あ".repeat(200));
  assert.equal(japanese, "あ".repeat(140));
  assert.ok(count(japanese) <= 280);
});
