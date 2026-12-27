// Post read tools: list_posts (summaries), get_post (one post or a group) and validate_post (the
// checks create_post would run, without writing). Texts branch on the views' own approval_required.
import { z } from "zod";
import { getPost, getPostGroup, listPosts, validatePost } from "@/lib/services/posts";
import { CreatePostBody, ListPostsQuery, PLATFORM_LABELS, type Platform } from "@/lib/apiV1/schemas";
import { PLATFORM_SETTINGS, YOUTUBE_TRANSLATION_KEYS } from "@/lib/apiV1/platformSettings";
import { PostGroupViewSchema, PostValidationSchema, PostViewSchema, type PostGroupView, type PostView } from "@/lib/apiV1/responses";
import { fitResult } from "../result";
import { issuesFor } from "../connectionErrors";
import { defineTool, type AnyMcpTool } from "../types";
import { GROUP_STATUS_WORDS, PostSummarySchema, count, listText, postLine, postStatusWords, toPostSummary } from "../views";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/** Allowed `settings` keys per platform, from Phase 1a's schemas; YouTube's translation keys are refused by the API. */
const SETTINGS_KEYS_TEXT = (Object.keys(PLATFORM_SETTINGS) as Platform[])
  .map((p) => {
    const keys = Object.keys(PLATFORM_SETTINGS[p].shape).filter((k) => !(YOUTUBE_TRANSLATION_KEYS as readonly string[]).includes(k));
    return `${p}: ${keys.length ? keys.join(", ") : "none"}`;
  })
  .join("; ");

/** Field docs for CreatePostBody, shared by validate_post and create_post. */
export const POST_FIELD_DOCS: Record<string, string> = {
  upload_id: "An id from create_upload or list_uploads whose status is completed and usable is true.",
  caption: "The caption used for every target that has no caption of its own.",
  title:
    "Optional title. YouTube needs one; YouTube, Facebook, LinkedIn and Pinterest show it as a title, and Instagram, TikTok, Bluesky and X put it before the caption.",
  ai_generated: "true marks the video as AI-generated on platforms that support a label.",
  targets: "One entry per account; each account at most once, and at most one X account.",
  "targets.account_id": "An id from list_accounts.",
  "targets.caption": "A caption for this account only.",
  "targets.title": "A title for this account only.",
  "targets.settings":
    `Per-platform options. Allowed keys: ${SETTINGS_KEYS_TEXT}. ` +
    "TikTok privacy, comment, duet, stitch and branded-content choices are made by a person on the approval page. " +
    "YouTube privacy_status and made_for_kids and the Pinterest board_id are suggestions there: that person makes the choice.",
  schedule:
    '{"type":"now"} publishes as soon as allowed; {"type":"at","at":"2026-12-10T15:00:00Z"} sets a time with a UTC offset.',
  allow_duplicate: "true posts a video again to an account that already has a post of it.",
};

/** The approval sentence (without a link when the post has no approval_url). */
export const approvalSentence = (url: string | null) =>
  url ? `Nothing is published until it is approved at ${url}.` : "Nothing is published until it is approved.";

export const listPostsTool = defineTool({
  name: "list_posts",
  title: "List posts",
  description:
    "Lists posts on this connection's accounts, newest first, with status, scheduled time, published link and any error. Filters: status, platform and created since. Captions are shortened to 140 characters here; get_post returns full details. Paginated with next_cursor.",
  annotations: READ_ONLY,
  write: false,
  input: z.strictObject({ ...ListPostsQuery.shape, limit: z.number().int().min(1).max(25).default(10) }),
  output: z.object({ posts: z.array(PostSummarySchema), next_cursor: z.string().nullable() }),
  fieldDocs: {
    status: "pending_approval, scheduled, posting, processing, posted, failed or draft.",
    since: "Only posts created at or after this time (ISO-8601 with a UTC offset).",
  },
  errors: [],
  run: async (actor, { cursor, limit, status, platform, since }) => {
    const page = await listPosts(actor, { cursor, limit, status, platform, since });
    const posts = page.posts.map(toPostSummary);
    const data = { posts, next_cursor: page.next_cursor };
    if (posts.length === 0) return { data, text: "No posts found." };
    const head = `${count(posts.length, "post")}${page.next_cursor ? "; more with cursor" : ""}:`;
    return { data, text: listText(head, posts.map((p) => postLine(p)), "posts") };
  },
});

function postText(p: PostView): string {
  const t = p.published_text;
  return (
    `Post ${p.id} on ${PLATFORM_LABELS[p.platform]} is ${postStatusWords(p)}.` +
    `${p.posted_at ? ` Published ${p.posted_at}.` : ""}` +
    `${p.post_url ? ` Link: ${p.post_url}.` : ""}` +
    `${p.error ? ` Error: ${p.error}.` : ""}` +
    `${t.truncated ? " The platform receives a shortened text (published_text)." : ""}` +
    `${t.will_fail ? ` It will fail as it stands: ${t.will_fail}` : ""}` +
    `${p.needs_choices.length ? ` The approval page asks for: ${p.needs_choices.join(", ")}.` : ""}` +
    `${p.approval_required ? ` ${approvalSentence(p.approval_url)}` : ""}`
  );
}

/** The header, the approval sentence right after it (so the text cap never drops it), then one whole line per post. */
function groupText(g: PostGroupView): string {
  const lines = g.posts.map((p) => postLine(p, p.published_text.will_fail ? ` · will fail: ${p.published_text.will_fail}` : ""));
  const head = [`Post group ${g.group_id} is ${GROUP_STATUS_WORDS[g.status]}:`, ...(g.approval_required ? [approvalSentence(g.approval_url)] : [])].join("\n");
  return listText(head, lines, "group.posts");
}

export const getPostTool = defineTool({
  name: "get_post",
  title: "Get post",
  description:
    "Returns one post (post_id) or every post in a post group (group_id): status, the exact title and caption each platform will receive, scheduled and published times, the published link, a readable error, and the approval link while a post waits for approval.",
  annotations: READ_ONLY,
  write: false,
  input: z
    .strictObject({ post_id: z.uuid().optional(), group_id: z.uuid().optional() })
    .refine((a) => (a.post_id === undefined) !== (a.group_id === undefined), { message: "send exactly one of post_id or group_id" }),
  output: z.object({ post: PostViewSchema.nullable(), group: PostGroupViewSchema.nullable(), text_shortened: z.boolean() }),
  errors: ["post_not_found", "group_not_found"],
  run: async (actor, { post_id, group_id }) => {
    if (post_id !== undefined) {
      const post = await getPost(actor, post_id);
      return { data: fitResult({ post, group: null, text_shortened: false }), text: postText(post) };
    }
    const group = await getPostGroup(actor, group_id!);
    return { data: fitResult({ post: null, group, text_shortened: false }), text: groupText(group) };
  },
});

export const validatePostTool = defineTool({
  name: "validate_post",
  title: "Check a post",
  description:
    "Checks a post without creating it: whether every target account and setting is accepted, caption length per platform, how many more posts each account takes within 24 hours of the chosen time, how many more posts this connection may create today, the exact text each platform will receive, what the approval page will ask for, and whether the post will wait for approval. Nothing is saved. A read-only connection may check posts; valid then means the content would be accepted.",
  annotations: READ_ONLY,
  write: false,
  input: CreatePostBody,
  output: PostValidationSchema.extend({ text_shortened: z.boolean() }),
  fieldDocs: POST_FIELD_DOCS,
  errors: [],
  run: async (actor, input) => {
    const checked = await validatePost(actor, input);
    const v = { ...checked, errors: issuesFor(actor, checked.errors), targets: checked.targets.map((t) => ({ ...t, errors: issuesFor(actor, t.errors) })) };
    const lines = [
      `${v.valid ? "Valid." : "Not valid yet."} ${v.approval_required ? "The posts would wait for approval before publishing." : "No approval would be needed."}` +
        `${v.key_posts_remaining_today !== null ? ` This connection can create ${v.key_posts_remaining_today} more posts today (UTC).` : ""}`,
    ];
    if (v.errors.length > 0) lines.push(`Problems with the whole post: ${v.errors.map((e) => `${e.path}: ${e.message}`).join("; ")}`);
    for (const t of v.targets) {
      lines.push(
        `- ${t.platform ? PLATFORM_LABELS[t.platform] : "unknown account"} ${t.account_id}: ${t.errors.map((e) => e.message).join("; ") || "ok"}` +
          `${t.posts_remaining !== null ? ` · ${t.posts_remaining} more posts fit on this account within 24 hours of that time` : ""}` +
          `${t.needs_choices.length ? ` · the approval page asks for ${t.needs_choices.join(", ")}` : ""}` +
          `${t.published_text?.will_fail ? ` · will fail: ${t.published_text.will_fail}` : ""}` +
          `${t.published_text?.truncated ? " · the platform receives a shortened text (published_text)" : ""}` +
          `${t.warnings.length ? ` · notes: ${t.warnings.join(" ")}` : ""}`,
      );
    }
    return { data: fitResult({ ...v, text_shortened: false }), text: lines.join("\n") };
  },
});

export const POST_READ_TOOLS: AnyMcpTool[] = [listPostsTool, getPostTool, validatePostTool];
