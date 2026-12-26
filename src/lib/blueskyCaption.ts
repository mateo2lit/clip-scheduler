/**
 * Bluesky's post length: at most 300 characters as people count them (graphemes) and 3,000 bytes.
 * Client-safe. Used by the create and edit routes (refuse) and by the uploader (shorten what was
 * already scheduled).
 */
export const BLUESKY_MAX_GRAPHEMES = 300;
const BLUESKY_MAX_BYTES = 3000;

function graphemes(text: string): string[] {
  const Segmenter = (Intl as any)?.Segmenter;
  if (!Segmenter) return Array.from(text);
  return Array.from(new Segmenter().segment(text), (s: any) => s.segment as string);
}

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** Why this text is too long for Bluesky, or null. */
export function blueskyTextProblem(text: string): string | null {
  const count = graphemes(text).length;
  if (count > BLUESKY_MAX_GRAPHEMES) {
    return `Bluesky posts can be up to ${BLUESKY_MAX_GRAPHEMES} characters, counting the title and hashtags. This one is ${count}.`;
  }
  if (bytes(text) > BLUESKY_MAX_BYTES) return "This text is too long for Bluesky. Shorten it, or use fewer emoji.";
  return null;
}

/** The text unchanged when it fits; otherwise cut, between words where possible, with an ellipsis. */
export function shortenForBluesky(text: string): string {
  if (!blueskyTextProblem(text)) return text;
  let kept = graphemes(text).slice(0, BLUESKY_MAX_GRAPHEMES - 1);
  while (kept.length > 0 && bytes(kept.join("")) > BLUESKY_MAX_BYTES - 3) kept = kept.slice(0, -1);
  // Drop the last, cut-off word (which could be half a link or hashtag) unless it is most of the text.
  if (/\S/.test(graphemes(text)[kept.length] ?? "")) {
    let cut = kept.length;
    while (cut > 0 && /\S/.test(kept[cut - 1])) cut--;
    if (cut > kept.length / 2) kept = kept.slice(0, cut);
  }
  return `${kept.join("").trimEnd()}…`;
}
