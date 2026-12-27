// What a post will actually publish, and the platforms' text limits.
// composedText mirrors the worker's composition (src/app/api/worker/run-scheduled/route.ts);
// publishedText then applies the cuts each uploader makes (src/lib/*Upload.ts), so it is exactly
// what the platform receives, also for website rows that never went through the API's limits.
// scripts/test-post-preview.mjs rebuilds each uploader's composition and must change with them.
// Limits (captionProblem) are checked on composedText, before any cut.
import type { Platform } from "@/lib/apiV1/schemas";
import { shortenForBluesky } from "@/lib/blueskyCaption";
import { shortenForX, xWeightedLength } from "@/lib/captionText";
import { cleanYouTubeText, joinCaption, publishableTitle } from "@/lib/postingRules";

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

/**
 * The title and caption the worker composes for a row (`settings` = that platform's `*_settings`).
 * A title of "" is sent as no title.
 */
export function composedText(row: RowText): ComposedText {
  const titleOverride = str(row.settings?.title_override);
  const descriptionOverride = str(row.settings?.description_override);
  const joined = joinCaption(row.title, row.description);
  switch (row.provider) {
    case "tiktok":
      return { title: null, caption: joinCaption(titleOverride || row.title, descriptionOverride ?? row.description) };
    case "instagram":
      // instagramUpload.ts sends no caption for a Story.
      return { title: null, caption: row.settings?.ig_type === "story" ? "" : joined };
    case "bluesky":
    case "x":
      return { title: null, caption: descriptionOverride || joined };
    case "facebook":
      return { title: titleOverride || publishableTitle(row.title), caption: descriptionOverride ?? row.description ?? "" };
    case "linkedin": {
      // linkedinUpload.ts: commentary = title, blank line, description (whichever there are); the
      // video's own title is the title. With no text at all the worker sends "New video".
      const description = descriptionOverride ?? row.description ?? "";
      const title = titleOverride || publishableTitle(row.title) || (description ? "" : "New video");
      return { title, caption: [title, description].filter(Boolean).join("\n\n") };
    }
    case "pinterest":
      return { title: publishableTitle(row.title), caption: descriptionOverride ?? row.description ?? "" };
    case "youtube":
      return { title: row.title || "Untitled Clip", caption: row.description ?? "" };
  }
}

const slice = (max: number) => (s: string) => s.slice(0, max);
/**
 * How each uploader shortens a title and a caption. X and Bluesky are cut by those platforms' own
 * count, between words or links; the others with `.slice(0, n)` (UTF-16 units). YouTube's two texts
 * are cleaned together (cleanYouTubeText).
 */
const UPLOADER_CUTS: Readonly<Record<Exclude<Platform, "youtube">, { title?: (s: string) => string; caption: (s: string) => string }>> = Object.freeze({
  x: { caption: shortenForX },
  bluesky: { caption: shortenForBluesky },
  instagram: { caption: slice(2200) },
  tiktok: { caption: slice(2200) },
  facebook: { title: slice(255), caption: slice(5000) },
  linkedin: { title: slice(200), caption: slice(3000) },
  pinterest: { title: slice(100), caption: slice(800) },
});

function uploaderCut(provider: Platform, composed: ComposedText): ComposedText {
  if (provider === "youtube") {
    const { title, description } = cleanYouTubeText(composed.title ?? "", composed.caption);
    return { title, caption: description };
  }
  const cuts = UPLOADER_CUTS[provider];
  return { title: composed.title !== null && cuts.title ? cuts.title(composed.title) : composed.title, caption: cuts.caption(composed.caption) };
}

/** Exactly what the platform receives for a row: composedText after the uploader's cuts. */
export function publishedText(row: RowText): PublishedText {
  const composed = composedText(row);
  const { title, caption } = uploaderCut(row.provider, composed);
  // YouTube refuses a blank title.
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
  // X's own weighted count (src/lib/captionText.ts), the one the website and the uploader use too.
  x: [limit("caption", 280, "x_weighted")],
  // The post record's lexicon: at most 300 graphemes and 3000 UTF-8 bytes.
  bluesky: [limit("caption", 300, "graphemes"), limit("caption", 3000, "utf8_bytes")],
  instagram: [limit("caption", 2200)],
  tiktok: [limit("caption", 2200)],
  linkedin: [limit("caption", 3000)],
  facebook: [limit("title", 255), limit("caption", 5000)],
  // YouTube's API: title 100 characters, description 5000 bytes.
  youtube: [limit("title", 100, "code_points"), limit("caption", 5000, "utf8_bytes")],
  pinterest: [limit("title", 100), limit("caption", 800)],
});

/** How long `s` is in the way `unit` counts. */
export function lengthIn(s: string, unit: Unit): number {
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

export type CaptionProblem = { field: "title" | "caption"; limit: number; length: number; unit: Unit };

/** The first limit the composed text breaks (title before caption) and how that limit counts, or null when it fits. */
export function captionProblem(platform: Platform, text: ComposedText): CaptionProblem | null {
  for (const l of CAPTION_LIMITS[platform] ?? []) {
    const value = text[l.field];
    if (value === null) continue;
    const length = lengthIn(value, l.unit);
    if (length > l.max) return { field: l.field, limit: l.max, length, unit: l.unit };
  }
  return null;
}
