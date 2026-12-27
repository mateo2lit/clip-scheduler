// Text of the analytics PDF and CSV exports. Client-safe.

import { CSV_BOM, csvText } from "./csv";
import { UNKNOWN } from "./engagement";

export type ReportPost = {
  title: string;
  platform: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares?: number;
  impressions?: number;
  clicks?: number;
  postedAt: string;
};

/** CSV of the posts. A number the platform doesn't report is written as "--", never as 0. */
export function analyticsCsv(posts: ReportPost[]): string {
  const headers = ["Title", "Platform", "Views", "Likes", "Comments", "Shares", "Impressions", "Clicks", "Posted At"];
  const rows = posts.map((m) => [
    csvText(m.title),
    m.platform,
    m.views ?? UNKNOWN,
    m.likes ?? UNKNOWN,
    m.comments ?? UNKNOWN,
    m.shares ?? UNKNOWN,
    m.impressions ?? UNKNOWN,
    m.clicks ?? UNKNOWN,
    m.postedAt,
  ]);
  return CSV_BOM + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
}

/** "clipdash-analytics-youtube-1w-2026-12-25.pdf" */
export function reportFilename(platform: string, range: string, ext: string, now: Date): string {
  const parts = ["clipdash-analytics", platform === "all" ? "" : platform, range, now.toISOString().slice(0, 10)];
  return `${parts.filter(Boolean).join("-")}.${ext}`;
}

/**
 * The PDF's built-in font only has Western European letters. Anything else (emoji, other
 * scripts) would print as garbage, so it is left out.
 */
export function pdfText(text: string): string {
  const kept = text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[^\x20-\x7E\u00A0-\u00FF]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /[A-Za-z0-9\u00C0-\u00FF]/.test(kept) ? kept : "(title can't be shown in this PDF)";
}
