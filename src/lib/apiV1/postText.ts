// How a target's text and settings become a stored post, and which text a platform refuses. Used by
// the API (services/posts.ts), the approval page's server side (services/approvals.ts) and the box in
// the chat (src/mcp-box), so none of them can disagree. No server code: it runs in a browser too.
import { captionProblem, type ComposedText } from "@/lib/services/postPreview";
import { ApiError, apiError } from "./errors";
import { validationError } from "./parse";
import { PLATFORM_LABELS, type Platform } from "./schemas";

type Settings = Record<string, unknown>;

/** The settings key each platform's AI label is stored under (as src/lib/postOptions.ts reads it). */
export const AI_LABEL_KEYS: Partial<Record<Platform, string>> = {
  tiktok: "aigc_disclosure",
  youtube: "contains_synthetic_media",
  instagram: "ai_generated",
  x: "made_with_ai",
  pinterest: "ai_generated",
};

/** The validated settings as stored: YouTube's privacy goes to its column, Instagram's type defaults to Reel, AI label added. Null when empty. */
export function storedSettings(provider: Platform, settings: Settings, aiGenerated: boolean): Settings | null {
  const out: Settings = { ...settings };
  if (provider === "youtube") delete out.privacy_status;
  if (provider === "instagram" && out.ig_type === undefined) out.ig_type = "reel";
  const aiKey = AI_LABEL_KEYS[provider];
  if (aiGenerated && aiKey) out[aiKey] = true;
  return Object.keys(out).length > 0 ? out : null;
}

/** A field's error path: `targets.N.<field>` when creating, the bare field when editing (`at` null). */
const fieldPath = (at: string | null, field: string) => (at ? `${at}.${field}` : field);

/**
 * The row's title and description columns. YouTube needs a title. LinkedIn publishes
 * title + caption, and the title also names the video there, so a LinkedIn target without a title
 * stores its caption as the title and an empty description. `at` is the target's path when
 * creating, null when editing.
 */
export function rowText(provider: Platform, title: string | undefined, caption: string, at: string | null): { title: string; description: string } {
  const hasTitle = title !== undefined && title.trim() !== "";
  if (provider === "youtube" && !hasTitle) {
    throw validationError(
      fieldPath(at, "title"),
      at ? 'YouTube needs a title: send "title" for the whole post, or "title" on this target' : "YouTube needs a title, so it cannot be empty",
    );
  }
  if (provider === "linkedin" && !hasTitle) {
    if (caption.trim() === "") {
      throw validationError(fieldPath(at, "caption"), `LinkedIn needs some text: send a caption or a title${at ? " for this target" : ""}`);
    }
    return { title: caption, description: "" };
  }
  // Only YouTube requires a title. Without one the others store "", as the website does.
  return { title: title ?? "", description: caption };
}

/** YouTube refuses "<" and ">" in a title or description: one validation error per field that has them. */
export function youtubeBracketErrors(text: { title: string | null; description: string }, at: string | null): ApiError[] {
  return ([["title", text.title], ["caption", text.description]] as const)
    .filter(([, value]) => value !== null && /[<>]/.test(value))
    .map(([field]) =>
      validationError(
        fieldPath(at, field),
        `YouTube does not accept "<" or ">" in a ${field === "title" ? "title" : "description"}; remove them from ${at ? "this target's" : "the"} ${field}`,
      ),
    );
}

/** caption_too_long for the first limit the composed (uncut) text breaks. An Instagram Story publishes no caption, so it never is. */
export function captionTooLongError(provider: Platform, accountId: string, text: ComposedText, settings: Settings | null): ApiError | null {
  if (provider === "instagram" && settings?.ig_type === "story") return null;
  const problem = captionProblem(provider, text);
  return problem ? apiError("caption_too_long", { platform: PLATFORM_LABELS[provider], account_id: accountId, ...problem }) : null;
}
