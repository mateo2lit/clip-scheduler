// Each platform's options as the box in the chat shows them. The keys and values are the API's own
// (apiV1/platformSettings.ts); the words are the website composer's. scripts/test-post-box-form.mjs checks
// that every option here is accepted by the API and that none the API takes is missing without a reason.
import { VALUE_WORDS, YOUTUBE_CATEGORY_NAMES, YOUTUBE_PRIVACY_OPTIONS } from "@/lib/approvalForm";
import type { Platform } from "@/lib/apiV1/schemas";

type Base = {
  key: string;
  label: string;
  hint?: string;
  /** Behind "More options", as on the website. */
  more?: boolean;
  /** Hidden for an Instagram Story, which has none of these. */
  notForStory?: boolean;
};
export type Choice = { value: string; label: string };
export type OptionField =
  /** A few buttons. `required`: nothing is chosen until the person does. */
  | (Base & { kind: "choice"; options: Choice[]; fallback?: string; required?: boolean })
  | (Base & { kind: "yesno"; required: true; yes: string; no: string })
  /** A list; `unset` is the platform's own default, which sends nothing. */
  | (Base & { kind: "select"; options: Choice[]; unset: string })
  | (Base & { kind: "toggle"; fallback: boolean; /** the switch shows the opposite of the stored value */ inverted?: boolean })
  | (Base & { kind: "text"; max: number; placeholder?: string; long?: boolean; type?: "url" | "date" })
  /** Stored in milliseconds, typed in seconds. */
  | (Base & { kind: "seconds" });

const words = (key: string, values: readonly string[]): Choice[] => values.map((value) => ({ value, label: VALUE_WORDS[key]?.[value] ?? value }));

/** The languages the composer offers for a Bluesky post. */
const LANGUAGES: Choice[] = ([
  ["en", "English"], ["es", "Spanish"], ["pt", "Portuguese"], ["fr", "French"], ["de", "German"], ["it", "Italian"], ["nl", "Dutch"], ["pl", "Polish"], ["tr", "Turkish"],
  ["ru", "Russian"], ["ar", "Arabic"], ["hi", "Hindi"], ["id", "Indonesian"], ["ja", "Japanese"], ["ko", "Korean"], ["zh-Hans", "Chinese (Simplified)"], ["zh-Hant", "Chinese (Traditional)"],
] as const).map(([value, label]) => ({ value, label }));

const ALT_TEXT = "Describe the video for people using screen readers (optional)";

export const PLATFORM_OPTIONS: Readonly<Record<Platform, readonly OptionField[]>> = {
  youtube: [
    { kind: "choice", key: "privacy_status", label: "Who can watch this video", options: [...YOUTUBE_PRIVACY_OPTIONS], required: true },
    { kind: "yesno", key: "made_for_kids", label: "Is this video made for kids?", yes: "Yes, it's made for kids", no: "No, it's not made for kids", required: true },
    { kind: "choice", key: "is_short", label: "Format", options: [{ value: "true", label: "Short" }, { value: "false", label: "Video" }], hint: "YouTube shows vertical or square videos up to 3 minutes as Shorts." },
    { kind: "select", key: "category", label: "Category", options: Object.entries(YOUTUBE_CATEGORY_NAMES).map(([value, label]) => ({ value, label })), unset: "Not set" },
    { kind: "text", key: "tags", label: "Tags", max: 500, placeholder: "Comma-separated, e.g. warzone, gaming highlights" },
    { kind: "toggle", key: "notify_subscribers", label: "Notify subscribers", fallback: true },
    { kind: "toggle", key: "has_paid_product_placement", label: "Includes paid promotion", fallback: false },
    { kind: "toggle", key: "allow_embedding", label: "Allow embedding", fallback: true, more: true },
    { kind: "toggle", key: "public_stats_viewable", label: "Show like count", fallback: true, more: true },
    { kind: "select", key: "license", label: "License", options: words("license", ["creativeCommon"]), unset: "Standard YouTube License", more: true },
    { kind: "text", key: "recording_date", label: "Recording date", max: 10, type: "date", more: true },
  ],
  // Chosen on the approval page, where TikTok's own rules are met.
  tiktok: [],
  instagram: [
    { kind: "choice", key: "ig_type", label: "Post type", options: words("ig_type", ["reel", "post", "story"]), fallback: "reel" },
    { kind: "text", key: "first_comment", label: "First comment", max: 2200, placeholder: "Add hashtags or a comment...", notForStory: true },
    { kind: "text", key: "user_tags", label: "Tag people", max: 1000, placeholder: "Usernames, e.g. @friend, @brand" },
    { kind: "text", key: "collaborators", label: "Collaborators", max: 200, placeholder: "Up to 3 usernames, e.g. @friend, @brand", hint: "They get an invite to be shown as co-authors of the post.", notForStory: true },
    { kind: "text", key: "audio_name", label: "Audio name", max: 100, placeholder: "Name your original audio (optional)", more: true, notForStory: true },
    { kind: "seconds", key: "cover_offset_ms", label: "Cover frame", more: true, notForStory: true },
    { kind: "toggle", key: "share_to_feed", label: "Also show in main feed", fallback: true, more: true, notForStory: true },
  ],
  facebook: [],
  linkedin: [
    { kind: "select", key: "visibility", label: "Audience", options: words("visibility", ["LOGGED_IN", "CONNECTIONS"]), unset: VALUE_WORDS.visibility.PUBLIC },
    { kind: "toggle", key: "disable_reshare", label: "Allow others to repost", fallback: false, inverted: true, more: true },
    { kind: "text", key: "alt_text", label: "Alt text", max: 1000, placeholder: ALT_TEXT, long: true, more: true },
  ],
  bluesky: [
    { kind: "select", key: "reply_gate", label: "Who can reply", options: words("reply_gate", ["following", "followers", "mentioned", "nobody"]), unset: "Everyone" },
    { kind: "select", key: "language", label: "Post language", options: LANGUAGES, unset: "Not set", more: true },
    { kind: "text", key: "alt_text", label: "Alt text", max: 1000, placeholder: ALT_TEXT, long: true, more: true },
    { kind: "select", key: "adult_label", label: "Content warning", options: words("adult_label", ["sexual", "nudity", "porn"]), unset: "None", more: true },
    { kind: "toggle", key: "graphic_media", label: "Graphic media", hint: "Violence, gore or injury", fallback: false, more: true },
    { kind: "toggle", key: "allow_quotes", label: "Allow quote posts", fallback: true, more: true },
  ],
  x: [
    { kind: "select", key: "reply_settings", label: "Who can reply", options: words("reply_settings", ["following", "verified", "mentionedUsers", "subscribers"]), unset: "Everyone" },
    { kind: "toggle", key: "paid_partnership", label: "Paid partnership", hint: 'Adds X\'s "Paid partnership" label', fallback: false, more: true },
  ],
  pinterest: [
    // The board is asked for per account (BoardPicker), not here.
    { kind: "text", key: "link", label: "Destination link", max: 2048, placeholder: "https://your-site.com (optional)", type: "url" },
    { kind: "text", key: "alt_text", label: "Alt text", max: 500, placeholder: ALT_TEXT, long: true, more: true },
    { kind: "seconds", key: "cover_offset_ms", label: "Cover frame", more: true },
  ],
};

/** Settings the API takes that the box does not offer, and why. */
export const NOT_IN_BOX: Readonly<Partial<Record<Platform, Readonly<Record<string, string>>>>> = {
  youtube: { playlist_id: "Playlist names come from YouTube and may not reach the chat; playlists are chosen on the website." },
  tiktok: { cover_timestamp_ms: "TikTok's options are chosen on the approval page." },
  pinterest: { board_id: "Asked for per account.", board_section_id: "Sections are chosen on the website." },
};
