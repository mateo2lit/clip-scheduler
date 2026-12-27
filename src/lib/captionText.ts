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

// ── X's own character count ──────────────────────────────────────────
// https://docs.x.com/fundamentals/counting-characters: after Unicode NFC, Latin text, punctuation
// and common symbols count 1 and any other character (Chinese, Japanese, Korean, …) counts 2, a
// whole emoji counts 2 however it is built, and a link counts 23 whatever its length. That page
// leaves the exact ranges to the configuration of X's twitter-text library; countsOnce holds them.

const X_LINK_WEIGHT = 23;

function countsOnce(cp: number): boolean {
  return cp <= 4351 || (cp >= 8192 && cp <= 8205) || (cp >= 8208 && cp <= 8223) || (cp >= 8242 && cp <= 8247);
}

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u;

/** X also turns a bare "example.com" into a link; these are the endings people use. */
const LINK_ENDINGS =
  "com|net|org|edu|gov|info|biz|io|co|ai|app|dev|me|tv|gg|ly|xyz|shop|store|online|site|live|link|club|news|blog|tech|bio|page|fm|uk|us|ca|de|fr|es|it|nl|eu|au|nz|in|jp|kr|br|mx|se|no|ch|be|pl";
const LINK_PATH = "(?:[/?#][a-z0-9\\u00c0-\\u024f\\u0400-\\u04ff!*'();:=+,.$/%#\\[\\]\\-_~@|&?]*)?";
// Groups: what stands before the link, then the link.
const LINK = new RegExp(
  `(^|[^a-z0-9@$#_./-])(https?://(?:[a-z0-9\\u00c0-\\u024f-]+\\.)+[a-z]{2,}(?::\\d+)?${LINK_PATH}|(?:[a-z0-9-]+\\.)+(?:${LINK_ENDINGS})(?![a-z0-9@_-])${LINK_PATH})`,
  "gi"
);

/** The text in pieces that must stay whole (a link, or one visible character) with X's count of each. */
function xPieces(text: string): { text: string; weight: number }[] {
  const pieces: { text: string; weight: number }[] = [];
  const addPlain = (plain: string) => {
    const segments: string[] = typeof Intl !== "undefined" && "Segmenter" in Intl
      ? Array.from(new Intl.Segmenter().segment(plain), (s) => s.segment)
      : Array.from(plain);
    for (const s of segments) {
      const isEmoji = EMOJI.test(s) && s !== "©" && s !== "®";
      const weight = isEmoji ? 2 : Array.from(s).reduce((sum, ch) => sum + (countsOnce(ch.codePointAt(0)!) ? 1 : 2), 0);
      pieces.push({ text: s, weight });
    }
  };
  const normal = text.normalize("NFC");
  let done = 0;
  for (const m of normal.matchAll(LINK)) {
    // Punctuation that ends the sentence isn't part of the link.
    const link = m[2].replace(/[.,!?;:'")\]]+$/, "");
    const start = m.index! + m[1].length;
    addPlain(normal.slice(done, start));
    pieces.push({ text: link, weight: X_LINK_WEIGHT });
    done = start + link.length;
  }
  addPlain(normal.slice(done));
  return pieces;
}

/** How many of X's 280 characters this text uses. */
export function xWeightedLength(text: string): number {
  return xPieces(text).reduce((sum, p) => sum + p.weight, 0);
}

/** The text unchanged when X accepts its length; otherwise cut there, never inside a link or an emoji. */
export function shortenForX(text: string): string {
  const pieces = xPieces(text);
  let used = 0;
  let kept = "";
  for (const p of pieces) {
    if (used + p.weight > X_CAPTION_LIMIT) return kept.trimEnd();
    used += p.weight;
    kept += p.text;
  }
  return text;
}
