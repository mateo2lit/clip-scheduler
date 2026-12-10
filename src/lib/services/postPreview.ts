// What a post will actually publish, and the platforms' text limits.
// publishedText mirrors src/app/api/worker/run-scheduled/route.ts's text composition per platform;
// if the worker's composition changes, this function and scripts/test-post-preview.mjs change with it.
import type { Platform } from "@/lib/apiV1/schemas";

type TextSettings = { title_override?: unknown; description_override?: unknown } | null | undefined;

export type PublishedText = { title: string | null; caption: string };

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** The title and caption the worker will send for a row (`settings` = that platform's `*_settings`). */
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
      return { title: null, caption: joined };
    case "bluesky":
    case "x":
      // X: the worker then cuts the text to 280 characters; captionProblem refuses longer text first.
      return { title: null, caption: descriptionOverride || joined };
    case "facebook":
    case "linkedin":
      return { title: titleOverride || row.title || "Clip Scheduler Upload", caption: descriptionOverride ?? row.description ?? "" };
    case "pinterest":
      return { title: row.title ?? "Clip Dash Upload", caption: descriptionOverride ?? row.description ?? "" };
    case "youtube":
      return { title: row.title ?? "Clip Scheduler Upload", caption: row.description ?? "" };
  }
}

type TextLimit = { title?: number; caption?: number; graphemes?: boolean };

/** Per-platform text limits (characters = code points; Bluesky counts graphemes). Facebook has none we enforce. */
export const CAPTION_LIMITS: Readonly<Partial<Record<Platform, TextLimit>>> = Object.freeze({
  x: { caption: 280 },
  bluesky: { caption: 300, graphemes: true },
  instagram: { caption: 2200 },
  tiktok: { caption: 2200 },
  linkedin: { caption: 3000 },
  youtube: { title: 100, caption: 5000 },
  pinterest: { title: 100, caption: 800 },
});

function lengthOf(s: string, graphemes: boolean): number {
  if (graphemes) return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].length;
  return [...s].length;
}

/** The first field over its platform's limit (title before caption), or null when both fit. */
export function captionProblem(platform: Platform, text: PublishedText): { field: "title" | "caption"; limit: number; length: number } | null {
  const limits = CAPTION_LIMITS[platform];
  if (!limits) return null;
  const graphemes = limits.graphemes === true;
  for (const field of ["title", "caption"] as const) {
    const limit = limits[field];
    const value = text[field];
    if (limit === undefined || value === null) continue;
    const length = lengthOf(value, graphemes);
    if (length > limit) return { field, limit, length };
  }
  return null;
}
