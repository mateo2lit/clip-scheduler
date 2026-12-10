// What a post will actually publish, and the platforms' text limits.
// composedText mirrors the worker's composition (src/app/api/worker/run-scheduled/route.ts);
// publishedText then applies the cuts each uploader makes (src/lib/*Upload.ts), so it is exactly
// what the platform receives, also for website rows that never went through the API's limits.
// scripts/test-post-preview.mjs rebuilds each uploader's composition and must change with them.
// Limits (captionProblem) are checked on composedText, before any cut.
import type { Platform } from "@/lib/apiV1/schemas";

type TextSettings = { title_override?: unknown; description_override?: unknown; ig_type?: unknown } | null | undefined;
type RowText = { provider: Platform; title: string | null; description: string | null; settings?: TextSettings };

/** The text before any uploader cut. */
export type ComposedText = { title: string | null; caption: string };
/**
 * What the platform receives. `truncated`: an uploader cut the title or caption to its limit.
 * `will_fail`: a plain reason the platform will refuse this post as it stands, else null.
 */
export type PublishedText = ComposedText & { truncated: boolean; will_fail: string | null };

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** The title and caption the worker composes for a row (`settings` = that platform's `*_settings`). */
export function composedText(row: RowText): ComposedText {
  const titleOverride = str(row.settings?.title_override);
  const descriptionOverride = str(row.settings?.description_override);
  // The worker's `${title ?? ""}\n\n${description ?? ""}`.trim() (Instagram, Bluesky, X).
  const joined = `${row.title ?? ""}\n\n${row.description ?? ""}`.trim();
  switch (row.provider) {
    case "tiktok": {
      const rawTitle = titleOverride || row.title || "";
      const title = rawTitle === "Untitled Clip" ? "" : rawTitle;
      const description = descriptionOverride ?? row.description ?? "";
      const caption = [title, description].map((s) => (s || "").trim()).filter(Boolean).join("\n\n") || "Clip Scheduler Upload";
      return { title: null, caption };
    }
    case "instagram":
      // instagramUpload.ts sends no caption for a Story.
      return { title: null, caption: row.settings?.ig_type === "story" ? "" : joined };
    case "bluesky":
    case "x":
      return { title: null, caption: descriptionOverride || joined };
    case "facebook":
      return { title: titleOverride || row.title || "Clip Scheduler Upload", caption: descriptionOverride ?? row.description ?? "" };
    case "linkedin": {
      // linkedinUpload.ts: commentary = title + "\n\n" + description (title alone when there is none);
      // the video's own title is the title.
      const title = titleOverride || row.title || "Clip Scheduler Upload";
      const description = descriptionOverride ?? row.description ?? "";
      return { title, caption: `${title}${description ? `\n\n${description}` : ""}` };
    }
    case "pinterest":
      return { title: row.title ?? "Clip Dash Upload", caption: descriptionOverride ?? row.description ?? "" };
    case "youtube":
      return { title: row.title ?? "Clip Scheduler Upload", caption: row.description ?? "" };
  }
}

/**
 * Each uploader's own `.slice(0, n)` (UTF-16 units): title, caption. Bluesky and YouTube do not cut.
 * X: route.ts and xUpload.ts:200 (280). Instagram: instagramUpload.ts:94 (2200). TikTok: tiktokUpload.ts:95
 * (2200). Facebook: facebookUpload.ts:83-84 (255, 5000). LinkedIn: linkedinUpload.ts:279 media title 200,
 * :270 commentary 3000. Pinterest: pinterestUpload.ts:160-161 (100, PINTEREST_DESCRIPTION_MAX 800).
 */
const UPLOADER_CUTS: Readonly<Record<Platform, { title?: number; caption?: number }>> = Object.freeze({
  x: { caption: 280 },
  instagram: { caption: 2200 },
  tiktok: { caption: 2200 },
  facebook: { title: 255, caption: 5000 },
  linkedin: { title: 200, caption: 3000 },
  pinterest: { title: 100, caption: 800 },
  bluesky: {},
  youtube: {},
});

/** Exactly what the platform receives for a row: composedText after the uploader's cuts. */
export function publishedText(row: RowText): PublishedText {
  const composed = composedText(row);
  const cuts = UPLOADER_CUTS[row.provider] ?? {};
  const title = composed.title !== null && cuts.title !== undefined ? composed.title.slice(0, cuts.title) : composed.title;
  const caption = cuts.caption !== undefined ? composed.caption.slice(0, cuts.caption) : composed.caption;
  // youtubeUpload.ts refuses an empty title ("Missing title"); YouTube refuses a blank one.
  const will_fail = row.provider === "youtube" && (composed.title ?? "").trim() === ""
    ? "YouTube needs a title, and this post has none, so publishing it would fail. Give it a title."
    : null;
  // A LinkedIn caption stored in the title (no description): the post text is the caption; the
  // 200-character cut of the video's own title does not cut what people read.
  const captionInTitle = row.provider === "linkedin" && !row.description && !!row.title;
  const titleCut = !captionInTitle && title !== composed.title;
  return { title, caption, truncated: titleCut || caption !== composed.caption, will_fail };
}

/**
 * How a limit counts: utf16 = JavaScript string length (what the uploaders' `.slice(0, n)` cuts);
 * code_points; graphemes = user-perceived characters; utf8_bytes; x_weighted = X's weighted count.
 */
export type Unit = "utf16" | "code_points" | "graphemes" | "utf8_bytes" | "x_weighted";
type TextLimit = { readonly field: "title" | "caption"; readonly max: number; readonly unit: Unit };
const limit = (field: "title" | "caption", max: number, unit: Unit = "utf16"): TextLimit => ({ field, max, unit });

/** Every limit a platform's text must meet, checked in order (titles first). */
export const CAPTION_LIMITS: Readonly<Record<Platform, readonly TextLimit[]>> = Object.freeze({
  // X's own weighted count, then the uploader's cut to 280 UTF-16 units (xUpload.ts), which a long link or a
  // multi-character emoji can exceed while the weighted count passes (captionProblem then names the reason).
  x: [limit("caption", 280, "x_weighted"), limit("caption", 280)],
  // The post record's lexicon: at most 300 graphemes and 3000 UTF-8 bytes (blueskyUpload.ts does not cut).
  bluesky: [limit("caption", 300, "graphemes"), limit("caption", 3000, "utf8_bytes")],
  instagram: [limit("caption", 2200)],
  tiktok: [limit("caption", 2200)],
  linkedin: [limit("caption", 3000)],
  facebook: [limit("title", 255), limit("caption", 5000)],
  // YouTube's API: title 100 characters, description 5000 bytes (youtubeUpload.ts does not cut either).
  youtube: [limit("title", 100, "code_points"), limit("caption", 5000, "utf8_bytes")],
  pinterest: [limit("title", 100), limit("caption", 800)],
});

const URL_IN_TEXT = /https?:\/\/\S+/gi;
const HAS_URL = /https?:\/\/\S+/i;
const X_URL_WEIGHT = 23;

/** Code points X counts as 1; every other one counts as 2. */
function xLight(cp: number): boolean {
  return cp <= 0x10ff || (cp >= 0x2000 && cp <= 0x200d) || (cp >= 0x2010 && cp <= 0x201f) || (cp >= 0x2032 && cp <= 0x2037);
}

const EMOJI = /\p{Extended_Pictographic}/u;

/**
 * An approximation of X's weighted length (twitter-text v3), per grapheme: a grapheme holding an
 * emoji counts 2 in total (ZWJ sequences, skin tones and variation selectors included); any other
 * grapheme counts 2 for each code point above U+10FF (except a few punctuation ranges) and 1 for the
 * rest; each http(s) link counts 23. X's own counter is the authority; this one does not treat bare
 * domains as links.
 */
export function xWeightedLength(s: string): number {
  const links = s.match(URL_IN_TEXT) ?? [];
  let n = links.length * X_URL_WEIGHT;
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s.replace(URL_IN_TEXT, ""))) {
    if (EMOJI.test(segment)) {
      n += 2;
      continue;
    }
    for (const ch of segment) n += xLight(ch.codePointAt(0)!) ? 1 : 2;
  }
  return n;
}

function lengthIn(s: string, unit: Unit): number {
  switch (unit) {
    case "utf16":
      return s.length;
    case "code_points":
      return [...s].length;
    case "graphemes":
      return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].length;
    case "utf8_bytes":
      return new TextEncoder().encode(s).length;
    case "x_weighted":
      return xWeightedLength(s);
  }
}

/**
 * Why X's 280-unit cut fails when X's own count passed: a long link (X counts it as 23) or an emoji
 * made of several characters (X counts it as 2).
 */
export type LengthReason = "long_link" | "emoji_sequence";

export type CaptionProblem = { field: "title" | "caption"; limit: number; length: number; unit: Unit; reason?: LengthReason };

/** The first limit the composed text breaks (title before caption) and how that limit counts, or null when it fits. */
export function captionProblem(platform: Platform, text: ComposedText): CaptionProblem | null {
  let weightedPassed = false;
  for (const l of CAPTION_LIMITS[platform] ?? []) {
    const value = text[l.field];
    if (value === null) continue;
    const length = lengthIn(value, l.unit);
    if (length <= l.max) {
      if (l.unit === "x_weighted") weightedPassed = true;
      continue;
    }
    const problem: CaptionProblem = { field: l.field, limit: l.max, length, unit: l.unit };
    if (weightedPassed) problem.reason = HAS_URL.test(value) ? "long_link" : "emoji_sequence";
    return problem;
  }
  return null;
}
