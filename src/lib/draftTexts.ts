// Rebuilds the upload page's caption fields from the rows of a saved draft.
//
// Each row stores the finished text for its platform (custom caption if there is one, hashtags
// added). To get the shared caption back as well, drafts saved from the upload page also keep it as
// `draft_base` inside the row's settings JSON, or inside text_post_content for a text post. Drafts
// saved before that have no `draft_base`, so the shared caption is worked out from the rows.
import { PLATFORM_SETTINGS_COLUMNS } from "@/lib/scheduledPostSettings";
import { UNTITLED, withHashtags } from "@/lib/captionText";

export type DraftBase = { title: string; description: string; hashtags: string[] };

export type RestoredTexts = DraftBase & {
  titleOverrides: Record<string, string>;
  descriptionOverrides: Record<string, string>;
};

/** Adds the shared caption to the body of a draft row about to be saved. */
export function attachDraftBase(body: Record<string, any>, base: DraftBase): void {
  const column = body.post_type === "text" ? "text_post_content" : PLATFORM_SETTINGS_COLUMNS[body.provider];
  if (column) body[column] = { ...(body[column] ?? {}), draft_base: base };
}

function readBase(value: any): DraftBase | null {
  if (!value || typeof value !== "object") return null;
  return {
    title: typeof value.title === "string" ? value.title : "",
    description: typeof value.description === "string" ? value.description : "",
    hashtags: Array.isArray(value.hashtags) ? value.hashtags.filter((t: unknown) => typeof t === "string") : [],
  };
}

function removeHashtags(text: string, hashtags: string[]): string {
  const suffix = withHashtags("", hashtags);
  if (!suffix) return text;
  if (text === suffix) return "";
  return text.endsWith(`\n\n${suffix}`) ? text.slice(0, -(suffix.length + 2)) : text;
}

/** The hashtag line every non-empty text ends with, or none if they don't all share one. */
function sharedHashtags(texts: string[]): string[] {
  const lines = texts.filter(Boolean).map((t) => /(?:^|\n\n)(#[^\s#]+(?: #[^\s#]+)*)$/.exec(t)?.[1] ?? "");
  if (lines.length === 0 || !lines[0] || lines.some((l) => l !== lines[0])) return [];
  return lines[0].split(" ").map((t) => t.slice(1));
}

export function restoreDraftTexts(rows: any[]): RestoredTexts {
  const parsed = rows.map((row) => {
    const isText = row.post_type === "text";
    const extras = (isText ? row.text_post_content : row[PLATFORM_SETTINGS_COLUMNS[row.provider] ?? ""]) ?? {};
    return {
      provider: String(row.provider ?? ""),
      title: isText || row.title === UNTITLED ? "" : String(row.title ?? ""),
      text: String((isText ? extras.body : row.description) ?? "").trim(),
      hashtags: isText && Array.isArray(extras.hashtags) ? (extras.hashtags as string[]) : null,
      base: readBase(extras.draft_base),
      custom: Boolean(extras.title_override || extras.description_override),
    };
  });

  const saved = parsed.find((r) => r.base)?.base ?? null;
  const ownTags = parsed.find((r) => r.hashtags)?.hashtags ?? null;
  // Text posts keep their hashtags beside the text; video posts have them inside it.
  const strip = (text: string, tags: string[]) => (ownTags ? text : removeHashtags(text, tags));

  let base: DraftBase;
  if (saved) {
    base = saved;
  } else {
    const hashtags = ownTags ?? sharedHashtags(parsed.map((r) => r.text));
    const plain = parsed.find((r) => !r.custom) ?? parsed[0];
    base = { title: plain?.title ?? "", description: strip(plain?.text ?? "", hashtags), hashtags };
  }

  const titleOverrides: Record<string, string> = {};
  const descriptionOverrides: Record<string, string> = {};
  for (const row of parsed) {
    if (!row.provider) continue;
    const text = strip(row.text, base.hashtags);
    if (row.title && row.title !== base.title) titleOverrides[row.provider] ??= row.title;
    if (text && text !== base.description.trim()) descriptionOverrides[row.provider] ??= text;
  }
  return { ...base, titleOverrides, descriptionOverrides };
}
