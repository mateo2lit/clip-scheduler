// Post write tools: create_post (idempotent by idempotency_key, source "mcp"), update_post,
// cancel_post and retry_post. Each service checks the key's mode itself. Texts branch on the
// returned views' own approval_required, never on a status this file expected.
import { z } from "zod";
import { cancelPost, createPost, editPost, retryPost } from "@/lib/services/posts";
import { CreatePostBody, PLATFORM_LABELS, UpdatePostBody } from "@/lib/apiV1/schemas";
import { DeletedPostSchema, PostGroupViewSchema, PostViewSchema } from "@/lib/apiV1/responses";
import { fitResult } from "../result";
import { defineTool, type AnyMcpTool } from "../types";
import { count, listText, listWords, postStatusWords } from "../views";
import { POST_FIELD_DOCS, approvalSentence } from "./postsRead";

const REPLAY_SENTENCE = "This is the stored result of an earlier call with the same idempotency_key; no new post was created. ";

export const createPostTool = defineTool({
  name: "create_post",
  title: "Create post",
  description:
    "Creates one post group: the same uploaded video on one or more of this connection's accounts, published now or at a set time. On most platforms the posts wait in pending_approval until the person who connected the accounts approves them at the returned approval_url; nothing is published before that. Each post's warnings say why it waits or what the approval page will ask. A repeated call with the same idempotency_key returns the first result instead of creating another post group.",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  write: true,
  input: CreatePostBody.safeExtend({ idempotency_key: z.string().trim().min(8).max(255) }),
  output: z.object({ group: PostGroupViewSchema, replayed: z.boolean(), waiting_for_approval: z.boolean(), text_shortened: z.boolean() }),
  fieldDocs: {
    ...POST_FIELD_DOCS,
    idempotency_key: "Any unique text for this post, such as a UUID. The same key with the same arguments returns the first result.",
  },
  errors: [
    "rate_limit_unavailable", "forbidden_mode", "tiktok_choices_made_at_approval", "caption_too_long", "upload_not_found",
    "upload_not_ready", "upload_deleted", "account_not_allowed", "platform_disabled", "duplicate_post",
    "x_duplicate_across_accounts", "cap_reached", "idempotency_conflict", "idempotency_in_progress", "rate_limited",
  ],
  run: async (actor, args) => {
    // The idempotency hash covers the post's arguments only, as REST hashes the body without the header.
    const { idempotency_key, ...input } = args;
    const { group, replayed } = await createPost(actor, input, { idempotencyKey: idempotency_key, source: "mcp" });
    const platforms = listWords([...new Set(group.posts.map((p) => PLATFORM_LABELS[p.platform]))]);
    const head = `${replayed ? REPLAY_SENTENCE : ""}Post group ${group.group_id}: ${count(group.posts.length, "post")} for ${platforms}`;
    const first = group.approval_required
      ? `${head}. Waiting for approval: nothing is published until the person who connected these accounts approves it at ${group.approval_url}. Posts not approved within 7 days are removed.`
      : `${head}, ${input.schedule.type === "now" ? "publishing within a few minutes" : `scheduled for ${group.posts[0]?.scheduled_for}`}. No approval is needed for these accounts.`;
    // One line per post with something to say. A "will fail" note opens its post's line, and those
    // lines come first, so the text cap drops other posts' notes before it drops one of these.
    const notes = group.posts
      .map((p) => {
        const parts = [...(p.published_text.will_fail ? [`will fail as it stands: ${p.published_text.will_fail}`] : []), ...p.warnings];
        return { fails: !!p.published_text.will_fail, parts, line: `- ${PLATFORM_LABELS[p.platform]} · id ${p.id}: ${parts.join(" ")}` };
      })
      .filter((n) => n.parts.length > 0)
      .sort((a, b) => Number(b.fails) - Number(a.fails));
    return {
      data: fitResult({ group, replayed, waiting_for_approval: group.approval_required, text_shortened: false }),
      text: listText(first, notes.map((n) => n.line), "group.posts"),
    };
  },
});

export const updatePostTool = defineTool({
  name: "update_post",
  title: "Edit post",
  description:
    "Changes the caption (also accepted as description), title or scheduled time of a post that is pending approval or scheduled. A change to a post that waits for approval restarts its 7-day window. With a connection in mode prepare, any change to a scheduled post sends it back to pending approval, the time included. With mode auto, a later time keeps the status except on TikTok, YouTube, LinkedIn and Pinterest; an earlier time needs approval again if a person approved or made the post; a text change does unless the post could skip it now. The video and per-platform settings cannot be changed.",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  write: true,
  input: UpdatePostBody.safeExtend({ post_id: z.uuid() }),
  output: PostViewSchema.extend({ text_shortened: z.boolean() }),
  fieldDocs: {
    post_id: "An id from list_posts, get_post or create_post.",
    caption: "The new caption.",
    description: "Another name for caption; send one of them.",
    title: "The new title (YouTube needs one).",
    scheduled_for: "The new time, ISO-8601 with a UTC offset, such as 2026-12-10T15:00:00Z; at most a year ahead.",
  },
  errors: ["rate_limit_unavailable", "forbidden_mode", "caption_too_long", "post_not_found", "post_not_editable", "platform_disabled", "cap_reached"],
  run: async (actor, args) => {
    const { post_id, ...changes } = args;
    const { post: v, changed } = await editPost(actor, post_id, changes);
    const data = fitResult({ ...v, text_shortened: false });
    if (changed.length === 0) return { data, text: `Post ${v.id}: nothing changed; it is ${postStatusWords(v)}.` };
    const waiting = v.approval_required
      ? ` ${approvalSentence(v.approval_url)} Posts not approved within 7 days of their last change are removed.`
      : "";
    return { data, text: `Post ${v.id} updated; it is ${postStatusWords(v)}.${waiting}` };
  },
});

export const cancelPostTool = defineTool({
  name: "cancel_post",
  title: "Cancel post",
  description:
    "Cancels and deletes a post that is pending approval or scheduled. Posts and drafts made on the ClipDash website can be cancelled only with a connection in mode auto. Posts that are publishing, published or failed cannot be cancelled.",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  write: true,
  input: z.strictObject({ post_id: z.uuid() }),
  output: DeletedPostSchema,
  errors: ["rate_limit_unavailable", "forbidden_mode", "post_not_found", "post_not_editable"],
  run: async (actor, { post_id }) => {
    const result = await cancelPost(actor, post_id);
    return { data: result, text: `Post ${result.id} was cancelled and deleted.` };
  },
});

export const retryPostTool = defineTool({
  name: "retry_post",
  title: "Retry failed post",
  description:
    "Retries a failed post now, using one of this connection's daily posts, if its video is still stored and the account's 24-hour limit allows it. With a connection in mode prepare it goes to pending_approval, even if a person approved it before. With mode auto it goes back to scheduled, except on TikTok, YouTube, LinkedIn and Pinterest, or when it could not skip approval now. When the platform already has the video, ClipDash checks on it again and does not send it twice; when the post may already be live, or is a text-only post from the website, the retry is refused and a person decides there.",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  write: true,
  input: z.strictObject({ post_id: z.uuid() }),
  output: PostViewSchema.extend({ text_shortened: z.boolean() }),
  errors: [
    "rate_limit_unavailable", "forbidden_mode", "post_not_found", "post_not_retryable", "upload_not_ready", "upload_deleted",
    "platform_disabled", "cap_reached", "rate_limited",
  ],
  run: async (actor, { post_id }) => {
    const v = await retryPost(actor, post_id);
    const text = v.approval_required
      ? `Post ${v.id} is waiting for approval: nothing is published until it is approved at ${v.approval_url}. Posts not approved within 7 days are removed.`
      : v.status === "processing"
        ? `${PLATFORM_LABELS[v.platform]} already has the video of post ${v.id}, so ClipDash is checking on it again instead of sending it twice. get_post shows the result in a few minutes.`
        : `Post ${v.id} is scheduled again for now; the publisher picks it up within a few minutes.`;
    return { data: fitResult({ ...v, text_shortened: false }), text };
  },
});

export const POST_WRITE_TOOLS: AnyMcpTool[] = [createPostTool, updatePostTool, cancelPostTool, retryPostTool];
