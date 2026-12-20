// Run: node --test scripts/test-claude-text.mjs
// Claude Haiku 5.5 thinks by default, so a reply can start with thinking blocks. The AI routes
// must read the answer from the text blocks, and a refusal or a reply cut off by max_tokens
// before any text must come back empty (the routes' existing "couldn't parse" path).
import test from "node:test";
import assert from "node:assert/strict";
import { claudeText } from "../src/lib/claudeText.ts";

const reply = (content, stop_reason = "end_turn") => ({ content, stop_reason });
const thinking = { type: "thinking", thinking: "", signature: "sig" };

test("the answer is read from the text block even when a thinking block comes first", () => {
  assert.equal(claudeText(reply([thinking, { type: "text", text: '{"ok":1}' }])), '{"ok":1}');
});

test("several text blocks are joined", () => {
  assert.equal(claudeText(reply([{ type: "text", text: "[1," }, thinking, { type: "text", text: "2]" }])), "[1,2]");
});

test("max_tokens reached while thinking gives empty text", () => {
  assert.equal(claudeText(reply([thinking], "max_tokens")), "");
});

test("a refusal gives empty text, even if some text came back", () => {
  assert.equal(claudeText(reply([{ type: "text", text: "partial" }], "refusal")), "");
});
