// MCP-only shapes built from Phase 1a's response schemas, and helpers for the text the tools show
// next to their structuredContent.
import { z } from "zod";
import { PostViewSchema, type PostGroupView, type PostView } from "@/lib/apiV1/responses";
import { PLATFORM_LABELS } from "@/lib/apiV1/schemas";

/** A post in list_posts: PostView without the full text, with the caption's first 140 characters. */
export const PostSummarySchema = PostViewSchema.pick({
  id: true,
  group_id: true,
  platform: true,
  account_id: true,
  status: true,
  scheduled_for: true,
  posted_at: true,
  error: true,
  post_url: true,
  approval_required: true,
  approval_url: true,
  needs_choices: true,
  source: true,
  read_only: true,
  created_at: true,
}).extend({ caption_preview: z.string() });
export type PostSummary = z.infer<typeof PostSummarySchema>;

const CAPTION_PREVIEW_CHARS = 140;

export function toPostSummary(v: PostView): PostSummary {
  return {
    id: v.id,
    group_id: v.group_id,
    platform: v.platform,
    account_id: v.account_id,
    status: v.status,
    scheduled_for: v.scheduled_for,
    posted_at: v.posted_at,
    error: v.error,
    post_url: v.post_url,
    approval_required: v.approval_required,
    approval_url: v.approval_url,
    needs_choices: v.needs_choices,
    source: v.source,
    read_only: v.read_only,
    created_at: v.created_at,
    caption_preview: v.caption.length > CAPTION_PREVIEW_CHARS ? `${v.caption.slice(0, CAPTION_PREVIEW_CHARS)}…` : v.caption,
  };
}

/** A post's status in words; "scheduled" names the time. */
export const POST_STATUS_WORDS: Record<PostView["status"], (scheduledFor: string | null) => string> = {
  pending_approval: () => "waiting for approval",
  scheduled: (at) => (at ? `scheduled for ${at}` : "scheduled"),
  posting: () => "publishing now",
  processing: () => "being processed by the platform",
  posted: () => "published",
  failed: () => "failed",
  draft: () => "a draft made on the Clip Dash website (cancel_post can delete it; it cannot be edited here)",
};

export const GROUP_STATUS_WORDS: Record<PostGroupView["status"], string> = {
  pending_approval: "waiting for approval",
  scheduled: "scheduled",
  in_progress: "publishing",
  posted: "published",
  partially_failed: "partly published, partly failed",
  failed: "failed",
  draft: "a draft",
};

export const postStatusWords = (p: { status: PostView["status"]; scheduled_for: string | null }) => POST_STATUS_WORDS[p.status](p.scheduled_for);

/** One line per post, as list_posts shows it (get_post's group text adds `extra`). */
export function postLine(p: PostSummary | PostView, extra = ""): string {
  return (
    `- ${postStatusWords(p)} · ${PLATFORM_LABELS[p.platform]} · id ${p.id}` +
    `${p.post_url ? ` · ${p.post_url}` : ""}` +
    `${p.approval_required ? ` · approve at ${p.approval_url}` : ""}` +
    `${p.needs_choices.length ? ` · the approval page asks for ${p.needs_choices.join(", ")}` : ""}` +
    `${p.error ? ` · error: ${p.error}` : ""}${extra}`
  );
}

/** Bytes as gigabytes (1024³), one decimal. */
export function gb(bytes: number): string {
  return (bytes / 1024 ** 3).toFixed(1);
}

/** Bytes as megabytes (1024²), one decimal. */
export function mb(bytes: number): string {
  return (bytes / 1_048_576).toFixed(1);
}

/** "A", "A and B", "A, B and C". */
export function listWords(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** "1 post", "2 posts": the count and the word, singular only for exactly one. */
export function count(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}
