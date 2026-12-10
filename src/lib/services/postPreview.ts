// What a post will actually publish, and the platforms' text limits.
// publishedText mirrors the worker (src/app/api/worker/run-scheduled/route.ts) AND the uploader each
// platform's text then goes through (src/lib/*Upload.ts); scripts/test-post-preview.mjs rebuilds each
// uploader's composition and must change with them. Fields a limit below guards are returned uncut
// (captionProblem refuses them before the uploader could cut); cuts made without a limit here are
// applied (LinkedIn's media title, 200).
import type { Platform } from "@/lib/apiV1/schemas";

type TextSettings = { title_override?: unknown; description_override?: unknown; ig_type?: unknown } | null | undefined;

export type PublishedText = { title: string | null; caption: string };

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** The title and caption the platform will receive for a row (`settings` = that platform's `*_settings`). */
export function publishedText(row: { provider: Platform; title: string | null; description: string | null; settings?: TextSettings }): PublishedText {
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
      // linkedinUpload.ts: commentary = title + "\n\n" + description (title alone when there is none),
      // and the video's own title cut to 200.
      const title = titleOverride || row.title || "Clip Scheduler Upload";
      const description = descriptionOverride ?? row.description ?? "";
      return { title: title.slice(0, LINKEDIN_MEDIA_TITLE_MAX), caption: `${title}${description ? `\n\n${description}` : ""}` };
    }
    case "pinterest":
      return { title: row.title ?? "Clip Dash Upload", caption: descriptionOverride ?? row.description ?? "" };
    case "youtube":
      return { title: row.title ?? "Clip Scheduler Upload", caption: row.description ?? "" };
  }
}

const LINKEDIN_MEDIA_TITLE_MAX = 200;

/**
 * How a limit counts: utf16 = JavaScript string length (what the uploaders' `.slice(0, n)` cuts);
 * graphemes = user-perceived characters; utf8_bytes; x_weighted = X's weighted count.
 */
export type Unit = "utf16" | "graphemes" | "utf8_bytes" | "x_weighted";
type TextLimit = { readonly field: "title" | "caption"; readonly max: number; readonly unit: Unit };
const limit = (field: "title" | "caption", max: number, unit: Unit = "utf16"): TextLimit => ({ field, max, unit });

/** Every limit a platform's text must meet, checked in order (titles first). */
export const CAPTION_LIMITS: Readonly<Record<Platform, readonly TextLimit[]>> = Object.freeze({
  // X's own weighted count, then the uploader's cut to 280 UTF-16 units (xUpload.ts), which a long link can exceed.
  x: [limit("caption", 280, "x_weighted"), limit("caption", 280)],
  // The post record's lexicon: at most 300 graphemes and 3000 UTF-8 bytes (blueskyUpload.ts does not cut).
  bluesky: [limit("caption", 300, "graphemes"), limit("caption", 3000, "utf8_bytes")],
  instagram: [limit("caption", 2200)],
  tiktok: [limit("caption", 2200)],
  linkedin: [limit("caption", 3000)],
  facebook: [limit("title", 255), limit("caption", 5000)],
  // YouTube's API: title 100 characters, description 5000 bytes (youtubeUpload.ts does not cut).
  youtube: [limit("title", 100), limit("caption", 5000, "utf8_bytes")],
  pinterest: [limit("title", 100), limit("caption", 800)],
});

const URL_IN_TEXT = /https?:\/\/\S+/gi;
const X_URL_WEIGHT = 23;

/** Code points X counts as 1; every other one counts as 2. */
function xLight(cp: number): boolean {
  return cp <= 0x10ff || (cp >= 0x2000 && cp <= 0x200d) || (cp >= 0x2010 && cp <= 0x201f) || (cp >= 0x2032 && cp <= 0x2037);
}

/**
 * An approximation of X's weighted length (twitter-text v3): each http(s) link counts 23, code points
 * above U+10FF count 2 (except a few punctuation ranges), the rest 1. X's own counter is the
 * authority; this one can overcount emoji sequences and does not treat bare domains as links.
 */
function xWeightedLength(s: string): number {
  const links = s.match(URL_IN_TEXT) ?? [];
  let n = links.length * X_URL_WEIGHT;
  for (const ch of s.replace(URL_IN_TEXT, "")) n += xLight(ch.codePointAt(0)!) ? 1 : 2;
  return n;
}

function lengthIn(s: string, unit: Unit): number {
  switch (unit) {
    case "utf16":
      return s.length;
    case "graphemes":
      return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].length;
    case "utf8_bytes":
      return new TextEncoder().encode(s).length;
    case "x_weighted":
      return xWeightedLength(s);
  }
}

/** The first limit the text breaks (title before caption) and how that limit counts, or null when it fits. */
export function captionProblem(platform: Platform, text: PublishedText): { field: "title" | "caption"; limit: number; length: number; unit: Unit } | null {
  for (const l of CAPTION_LIMITS[platform] ?? []) {
    const value = text[l.field];
    if (value === null) continue;
    const length = lengthIn(value, l.unit);
    if (length > l.max) return { field: l.field, limit: l.max, length, unit: l.unit };
  }
  return null;
}
