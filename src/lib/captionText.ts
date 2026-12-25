// The exact text each platform receives from the upload page, so the page can count it before
// scheduling. Client-safe. Uses the same rules as the create route and the worker.
import { blueskyTextProblem } from "@/lib/blueskyCaption";
import { joinCaption, youtubeTextProblem } from "@/lib/postingRules";

export const X_CAPTION_LIMIT = 280;
/** For the counter; youtubeTextProblem enforces it. */
export const YOUTUBE_TITLE_MAX = 100;

/** What the create route stores when a YouTube post has no title (older drafts: on any platform). */
export const UNTITLED = "Untitled Clip";

export type CaptionInput = {
  title: string;
  description: string;
  hashtags: string[];
  titleOverrides: Record<string, string>;
  descriptionOverrides: Record<string, string>;
};

/** The caption with its hashtags on their own line at the end, the way every post stores them. */
export function withHashtags(text: string | null | undefined, hashtags: string[]): string {
  const base = (text || "").trim();
  const suffix = hashtags.map((t) => `#${t}`).join(" ");
  if (!suffix) return base;
  return base ? `${base}\n\n${suffix}` : suffix;
}

/** The full caption for a video on Bluesky or X, which have no separate title. */
export function videoCaption(platform: string, c: CaptionInput): string {
  const custom = (c.descriptionOverrides[platform] || "").trim();
  if (custom) return withHashtags(custom, c.hashtags);
  return joinCaption(c.titleOverrides[platform] || c.title, withHashtags(c.description, c.hashtags));
}

/** The full text of a text-only post. */
export function textPostCaption(platform: string, body: string, overrides: Record<string, string>, hashtags: string[]): string {
  return withHashtags((overrides[platform] || "").trim() || body, hashtags);
}

function blueskyProblem(caption: string): string | null {
  const problem = blueskyTextProblem(caption);
  return problem && `${problem} You can also customize the text for Bluesky.`;
}

/** Why a text post can't be scheduled as written, or null. */
export function textPostProblem(platforms: string[], body: string, overrides: Record<string, string>, hashtags: string[]): string | null {
  if (!platforms.includes("bluesky")) return null;
  return blueskyProblem(textPostCaption("bluesky", body, overrides, hashtags));
}

/** Why a video post can't be scheduled as written (the platform would refuse it), or null. */
export function videoCaptionProblem(platforms: string[], c: CaptionInput): string | null {
  if (platforms.includes("bluesky")) {
    const problem = blueskyProblem(videoCaption("bluesky", c));
    if (problem) return problem;
  }
  if (platforms.includes("youtube")) {
    const title = c.titleOverrides.youtube || c.title;
    const description = withHashtags((c.descriptionOverrides.youtube || "").trim() || c.description, c.hashtags);
    const problem = youtubeTextProblem(title, description);
    if (problem) return `${problem} You can also customize the caption for YouTube.`;
  }
  return null;
}
