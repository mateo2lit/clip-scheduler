import type Anthropic from "@anthropic-ai/sdk";

/**
 * The answer text of a Claude reply.
 *
 * Claude Haiku 5.5 thinks by default, so a reply can start with `thinking` blocks:
 * read the text blocks by type, never `content[0]`. A refusal (`stop_reason: "refusal"`,
 * Haiku 5.5 runs safety classifiers and has no server-side fallback) or a reply that hit
 * `max_tokens` before writing any text gives "", so the caller falls into the same
 * "couldn't parse the AI response" path it already has.
 */
export function claudeText(message: Anthropic.Message): string {
  if (message.stop_reason === "refusal") {
    console.warn("[claudeText] Claude declined the request (refusal)");
    return "";
  }
  const text = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  if (!text && message.stop_reason === "max_tokens") {
    console.warn("[claudeText] max_tokens reached before any answer text");
  }
  return text;
}
