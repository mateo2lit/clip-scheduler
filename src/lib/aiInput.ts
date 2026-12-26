/**
 * Size limits for text and lists that go into a Claude prompt. Longer input is cut, never refused,
 * so a long description still gets an answer.
 *
 * Import-free so it can be unit-tested standalone (scripts/test-ai-guard.mjs).
 */

/** Largest request body a text-only AI route reads. The app's own requests are far below this. */
export const MAX_AI_BODY_BYTES = 512 * 1024;

/** The same for the routes that also get stills from the video (videoFrames.ts sends up to 2.5 MB). */
export const MAX_AI_STILLS_BODY_BYTES = 3 * 1024 * 1024;

export const AI_TEXT_LIMITS = {
  title: 300,
  context: 3000,
  description: 5000,
  filename: 200,
  tag: 100,
  /** Platform, tone, range and similar single words. */
  word: 40,
} as const;

export const MAX_AI_TAGS = 50;
export const MAX_AI_PLATFORMS = 12;
export const MAX_AI_METRICS = 500;

/** `value` as trimmed text of at most `max` characters; anything that isn't text becomes "". */
export function aiText(value: unknown, max: number): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value).trim().slice(0, max);
}

/** The non-empty text entries of a list, each cut to `maxChars`, at most `maxItems` of them. */
export function aiTextList(value: unknown, maxItems: number, maxChars: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (out.length >= maxItems) break;
    const text = aiText(item, maxChars);
    if (text) out.push(text);
  }
  return out;
}

/** A finite number, or 0. */
export function aiNumber(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}
