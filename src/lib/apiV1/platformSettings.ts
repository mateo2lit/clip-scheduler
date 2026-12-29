// Per-platform `settings` accepted on a post target. Keys are the ones the worker and
// postOptions.ts read from each row's `*_settings` JSON (YouTube's privacy_status goes to
// the row's privacy_status column instead). Unknown keys are refused. TikTok's privacy,
// interaction and branded-content choices are made by a person on the approval page.
import { z } from "zod";
import type { Platform } from "./schemas";

// The composer's stored names, then the approval page's own names (TikTokApprovalChoices in schemas.ts).
export const TIKTOK_APPROVAL_ONLY_KEYS = [
  "privacy_level", "allow_comments", "allow_duet", "allow_stitch", "brand_organic_toggle", "brand_content_toggle",
  "commercial", "brand_organic", "brand_content", "music_consent", "rights_consent",
] as const;
// YouTube publishes these, but the approval page cannot show translated text yet, so the API
// refuses them for now (the website composer still sets them).
export const YOUTUBE_TRANSLATION_KEYS = ["default_language", "localizations"] as const;
const YOUTUBE_TRANSLATIONS_MESSAGE = "Translated titles and descriptions can't be set through the API yet.";
// Same keys as CATEGORY_IDS in src/lib/youtubeUpload.ts (test-api-v1-post-input.mjs checks they match).
export const YOUTUBE_CATEGORIES = [
  "film", "autos", "music", "pets", "sports", "travel", "gaming", "comedy",
  "entertainment", "news", "howto", "education", "science", "nonprofit",
] as const;
const LANG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
const Ms = z.number().int().min(0).max(86_400_000);
const NumericId = z.string().regex(/^\d{1,32}$/);

export const PLATFORM_SETTINGS = {
  youtube: z.strictObject({
    privacy_status: z.enum(["public", "unlisted", "private"]).optional(),
    is_short: z.boolean().optional(),
    category: z.enum(YOUTUBE_CATEGORIES).optional(),
    notify_subscribers: z.boolean().optional(),
    allow_embedding: z.boolean().optional(),
    made_for_kids: z.boolean().optional(),
    public_stats_viewable: z.boolean().optional(),
    has_paid_product_placement: z.boolean().optional(),
    tags: z.union([z.string().max(500), z.array(z.string().max(100)).max(100)]).optional(),
    license: z.enum(["youtube", "creativeCommon"]).optional(),
    recording_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    playlist_id: z.string().min(1).max(64).optional(),
  }),
  tiktok: z.strictObject({ cover_timestamp_ms: Ms.optional() }),
  instagram: z.strictObject({
    ig_type: z.enum(["post", "reel", "story"]).optional(),
    first_comment: z.string().max(2200).optional(),
    collaborators: z.union([z.string().max(200), z.array(z.string().max(30)).max(3)]).optional(),
    share_to_feed: z.boolean().optional(),
    cover_offset_ms: Ms.optional(),
    user_tags: z.union([z.string().max(1000), z.array(z.string().max(30)).max(20)]).optional(),
    audio_name: z.string().max(100).optional(),
  }),
  facebook: z.strictObject({}),
  linkedin: z.strictObject({
    visibility: z.enum(["PUBLIC", "CONNECTIONS", "LOGGED_IN"]).optional(),
    disable_reshare: z.boolean().optional(),
    alt_text: z.string().max(1000).optional(),
  }),
  bluesky: z.strictObject({
    language: z.string().regex(LANG).optional(),
    alt_text: z.string().max(1000).optional(),
    reply_gate: z.enum(["following", "mentioned", "followers", "nobody"]).optional(),
    adult_label: z.enum(["sexual", "nudity", "porn"]).optional(),
    graphic_media: z.boolean().optional(),
    allow_quotes: z.boolean().optional(),
  }),
  x: z.strictObject({
    reply_settings: z.enum(["following", "mentionedUsers", "subscribers", "verified"]).optional(),
    paid_partnership: z.boolean().optional(),
  }),
  pinterest: z.strictObject({
    board_id: NumericId.optional(),
    board_section_id: NumericId.optional(),
    link: z.url({ protocol: /^https?$/ }).max(2048).optional(),
    alt_text: z.string().max(500).optional(),
    cover_offset_ms: Ms.optional(),
  }),
} satisfies Record<Platform, z.ZodType>;

export type SettingsCheck =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; code: "tiktok_choices_made_at_approval"; fields: string[] }
  | { ok: false; code: "validation_failed"; issues: Array<{ path: string; message: string }> };

/**
 * TikTok approval-only keys are reported first, as their own code, and YouTube's translation keys
 * with their own message; then the strict schema runs.
 * Issue paths are relative to the settings object ("board_id"); an unknown key is reported at its own name.
 */
export function checkTargetSettings(platform: Platform, raw: Record<string, unknown> | undefined): SettingsCheck {
  if (platform === "tiktok") {
    const fields = TIKTOK_APPROVAL_ONLY_KEYS.filter((k) => raw && k in raw);
    if (fields.length > 0) return { ok: false, code: "tiktok_choices_made_at_approval", fields: [...fields] };
  }
  if (platform === "youtube") {
    const fields = YOUTUBE_TRANSLATION_KEYS.filter((k) => raw && k in raw);
    if (fields.length > 0) {
      return { ok: false, code: "validation_failed", issues: fields.map((path) => ({ path, message: YOUTUBE_TRANSLATIONS_MESSAGE })) };
    }
  }
  const schema = PLATFORM_SETTINGS[platform];
  const parsed = schema.safeParse(raw ?? {});
  if (parsed.success) return { ok: true, value: parsed.data as Record<string, unknown> };

  const issues = parsed.error.issues.flatMap((issue) => {
    const at = issue.path.map(String);
    if (issue.code === "unrecognized_keys") {
      const allowed = allowedKeysAt(schema, at);
      const message = at.length > 0
        ? `is not allowed here; allowed: ${allowed.join(", ")}`
        : allowed.length > 0 ? `is not a ${platform} setting; allowed: ${allowed.join(", ")}` : `${platform} takes no settings`;
      return issue.keys.map((key) => ({ path: [...at, key].join("."), message }));
    }
    return [{ path: at.join("."), message: issue.message }];
  });
  return { ok: false, code: "validation_failed", issues };
}

/** The keys of the strict object found at `path` inside `schema` (through optionals and arrays). */
function allowedKeysAt(schema: z.ZodType, path: string[]): string[] {
  let node: z.ZodType | undefined = schema;
  const unwrap = () => {
    while (node instanceof z.ZodOptional) node = node.unwrap() as z.ZodType;
  };
  for (const segment of path) {
    unwrap();
    if (node instanceof z.ZodArray) node = node.element as z.ZodType;
    else if (node instanceof z.ZodObject) node = (node.shape as Record<string, z.ZodType>)[segment];
    else return [];
  }
  unwrap();
  return node instanceof z.ZodObject ? Object.keys(node.shape) : [];
}
