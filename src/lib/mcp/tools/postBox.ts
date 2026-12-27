// The Clip Dash box in the chat. open_post_box is the assistant's tool: it reads nothing and creates
// nothing, it only opens the box with what the person already said. The box_ tools are what the box
// itself calls ("visibility: app"). That label is a request to the chat app, not a lock: this server
// answers any caller with the right key. So nothing here may approve or publish (that is
// postBoxApprove.ts, with its own conditions), and what the assistant may not know goes only through
// privateMeta below.
import { z } from "zod";
import { accountList } from "@/lib/services/accounts";
import { boxState, boxUploadLink, boxVideo, privateAccountNames, privateBoards, submitBox, type BoxState } from "@/lib/services/postBox";
import { offerChatApproval } from "@/lib/services/chatApprovals";
import { listUploads } from "@/lib/services/uploadTickets";
import { CreatePostBody, PLATFORM_LABELS, PlatformSchema } from "@/lib/apiV1/schemas";
import { IssueSchema, ListAccountsResponse, UploadViewSchema } from "@/lib/apiV1/responses";
import { validationError } from "@/lib/apiV1/parse";
import { siteUrl } from "@/lib/apiV1/urls";
import { requireMode, type Actor } from "@/lib/auth/actor";
import { chatApprovalAllowed } from "@/lib/oauth/chatApproval";
import { OpenPostBoxInput, PostDraftSchema, normalizeDraft } from "@/lib/postBox/draft";
import { newBoxId } from "@/lib/postBox/boxId";
import { MCP_MAX_DATA_BYTES, jsonBytes } from "../result";
import { issuesFor } from "../connectionErrors";
import { defineTool, type AnyMcpTool } from "../types";
import { mayShowPrivateData } from "@/lib/mcp/ui/trust";
import { POST_BOX_URI } from "../ui/resource";
import { count } from "../views";
import { POST_FIELD_DOCS } from "./postsRead";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/** Where the box finds what is meant for it alone. */
export const BOX_META_KEY = "clipdash/box";
/** Tools the chat app offers to the box, not to the assistant. */
export const FOR_THE_BOX = { ui: { visibility: ["app"] } };

/**
 * The one way private platform data leaves this file: into _meta, and only for a connection that
 * mayShowPrivateData allows. Never put its values into `data` or `text`.
 */
export async function privateMeta(actor: Actor, read: () => Promise<Record<string, unknown> | null>): Promise<Record<string, unknown>> {
  return (await mayShowPrivateData(actor)) ? ((await read()) ?? {}) : {};
}
export const boxMeta = (values: Record<string, unknown>) => (Object.keys(values).length > 0 ? { meta: { [BOX_META_KEY]: values } } : {});

export const BoxId = z.uuid();
const BoxPostSchema = z.object({
  id: z.uuid(),
  platform: PlatformSchema,
  account_id: z.uuid().nullable(),
  state: z.enum(["waiting", "scheduled", "posting", "posted", "failed", "removed"]),
  scheduled_for: z.string().nullable(),
  post_url: z.string().nullable(),
  error: z.string().nullable(),
});
export const BoxStateSchema = z.object({
  state: z.enum(["open", "submitted", "removed", "expired"]),
  approval_url: z.string().nullable(),
  posts: z.array(BoxPostSchema),
});

const STATE_WORDS: Record<BoxState["state"], string> = {
  open: "The box has made no posts yet.",
  submitted: "The box has made its posts.",
  removed: "The posts this box made were removed.",
  expired: "This box is from an earlier chat and can make no posts. open_post_box opens a new one.",
};
export function stateText(box: BoxState): string {
  if (box.state !== "submitted") return STATE_WORDS[box.state];
  const lines = box.posts.map((p) => `${PLATFORM_LABELS[p.platform]}: ${p.state}${p.post_url ? ` ${p.post_url}` : ""}`);
  return `${count(box.posts.length, "post")}. ${lines.join("; ")}.${box.approval_url ? ` Nothing is published until the person approves at ${box.approval_url}.` : ""}`;
}

const NO_BOX = "create_post takes the same details without a box and returns an approval_url, where the person checks every option and approves.";

export const openPostBoxTool = defineTool({
  name: "open_post_box",
  title: "Open the Clip Dash post box",
  description:
    "The first step when a person wants to post a video: shows them a Clip Dash box in the chat, filled in with what they said, where they pick the video, accounts, caption, time and each platform's options, and submit. Every argument is optional and only a starting point. Opening it creates and publishes nothing. create_post is for apps that cannot show the box, and for a person who asked for no box.",
  annotations: READ_ONLY,
  write: false,
  input: OpenPostBoxInput,
  output: z.object({
    box_id: BoxId,
    box: z.enum(["shown", "not_supported", "unknown"]),
    draft: PostDraftSchema,
    ignored: z.array(z.string()),
  }),
  fieldDocs: {
    upload_id: "The video, when it is known: an id from list_uploads or create_upload. The person can also pick or upload one in the box.",
    caption: "The caption, when the person gave or agreed to one. They can change it in the box.",
    title: POST_FIELD_DOCS.title,
    platform_captions: "Captions for single platforms, by platform name.",
    platforms: "The platforms the person named.",
    account_ids: "Ids from list_accounts, when the person named an account rather than a platform.",
    time: 'When to post: "now", a time with a UTC offset, or a clock time without one, such as 2026-12-28T17:00, which the box reads in the person\'s own time zone.',
    ai_generated: POST_FIELD_DOCS.ai_generated,
    settings: `Options by platform name, for example {"instagram":{"ig_type":"reel"}}. ${POST_FIELD_DOCS["targets.settings"]}`,
  },
  errors: ["forbidden_mode"],
  meta: { ui: { resourceUri: POST_BOX_URI, visibility: ["model"] }, "ui/resourceUri": POST_BOX_URI },
  run: async (actor, args, { drawsBoxes }) => {
    requireMode(actor, "create posts");
    const { draft, ignored } = normalizeDraft(args);
    const box_id = newBoxId();
    const box = drawsBoxes === null ? ("unknown" as const) : drawsBoxes ? ("shown" as const) : ("not_supported" as const);
    const data = { box_id, box, draft, ignored };
    if (jsonBytes(data) > MCP_MAX_DATA_BYTES) throw validationError("caption", "the captions and settings are too long together; send shorter ones");
    const after = `Nothing has been created. Once the person submits, get_post with group_id ${box_id} shows the posts, which then wait for their approval.`;
    const text = {
      shown: `The Clip Dash box is on screen, and the person makes the choices there. ${after}`,
      not_supported: `This app cannot show the Clip Dash box, so nothing opened and nothing was created. ${NO_BOX}`,
      unknown: `Where this app can draw it, the Clip Dash box is on screen and the person makes the choices there. ${after} If the person sees no box, ${NO_BOX}`,
    }[box];
    return { data, text: ignored.length > 0 ? `${text}\nLeft out: ${ignored.join(" ")}` : text };
  },
});

export const boxLoadTool = defineTool({
  name: "box_load",
  title: "Load the post box",
  description:
    "Used by the Clip Dash box on screen: the accounts it can post to, why other platforms are not available, recent videos, and what became of the posts this box already made. Creates nothing.",
  annotations: READ_ONLY,
  write: false,
  input: z.strictObject({ box_id: BoxId.optional() }),
  output: z.object({
    box_id: BoxId,
    box: BoxStateSchema,
    can_submit: z.boolean(),
    accounts: ListAccountsResponse.shape.accounts,
    unavailable_platforms: ListAccountsResponse.shape.unavailable_platforms,
    uploads: z.array(UploadViewSchema),
    // Whether box_boards can show Pinterest boards to this connection; else the approval page asks.
    boards_in_box: z.boolean(),
    site_url: z.string(),
  }),
  errors: [],
  meta: FOR_THE_BOX,
  run: async (actor, { box_id }, { drawsBoxes }) => {
    const id = box_id ?? newBoxId();
    const [box, list, page, boards_in_box, names] = await Promise.all([
      boxState(actor, id),
      accountList(actor),
      listUploads(actor, { limit: 12 }),
      mayShowPrivateData(actor),
      privateMeta(actor, async () => {
        const [account_names, approve_in_box] = await Promise.all([privateAccountNames(actor), drawsBoxes === true && chatApprovalAllowed(actor)]);
        return { account_names, ...(approve_in_box ? { approve_in_box } : {}) };
      }),
    ]);
    return {
      data: {
        box_id: id, box, can_submit: actor.mode !== "read", accounts: list.accounts, unavailable_platforms: list.unavailable_platforms,
        uploads: page.uploads, boards_in_box, site_url: siteUrl(),
      },
      text: `${stateText(box)} ${count(list.accounts.length, "account")} and ${count(page.uploads.length, "recent video")} loaded.`,
      ...boxMeta(names),
    };
  },
});

export const boxVideoTool = defineTool({
  name: "box_video",
  title: "Show a video in the post box",
  description: "Used by the Clip Dash box on screen: one video's status, length and size, and a short-lived address for the box's own preview player.",
  annotations: READ_ONLY,
  write: false,
  input: z.strictObject({ upload_id: z.uuid() }),
  output: UploadViewSchema,
  errors: ["upload_not_found"],
  meta: FOR_THE_BOX,
  run: async (actor, { upload_id }) => {
    const { upload, previewUrl, previewSeconds } = await boxVideo(actor, upload_id);
    // The preview address opens the file without signing in, so it is for the player only.
    return { data: upload, text: `Video ${upload.id}: ${upload.status}.`, ...boxMeta(previewUrl ? { preview_url: previewUrl, preview_seconds: previewSeconds } : {}) };
  },
});

export const boxBoardsTool = defineTool({
  name: "box_boards",
  title: "List boards for the post box",
  description:
    "Used by the Clip Dash box on screen: the boards of one Pinterest account, for its board picker. Board names go to the box only and are not part of this answer; available says whether the box got them. Without them the approval page asks for the board.",
  annotations: READ_ONLY,
  write: false,
  input: z.strictObject({ account_id: z.uuid() }),
  output: z.object({ available: z.boolean() }),
  errors: ["account_not_allowed"],
  meta: FOR_THE_BOX,
  run: async (actor, { account_id }) => {
    const found = await privateMeta(actor, async () => {
      const r = await privateBoards(actor, account_id);
      if (!r) return null;
      // Up to 1,000 boards, as many as fit in one result.
      let boards = r.boards;
      while (jsonBytes(boards) > MCP_MAX_DATA_BYTES - 1_000) boards = boards.slice(0, Math.floor(boards.length * 0.8));
      return { boards, more_boards: r.more || boards.length < r.boards.length };
    });
    const available = "boards" in found;
    return { data: { available }, text: available ? "The box has the boards." : "The approval page asks for the board.", ...boxMeta(found) };
  },
});

export const boxUploadTool = defineTool({
  name: "box_upload",
  title: "Get an upload link for the post box",
  description:
    "Used by the Clip Dash box on screen: starts an upload and returns a link where the person drops one MP4, MOV or M4V video in their browser. The link works for 2 hours and only for this upload.",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  write: true,
  input: z.strictObject({}),
  output: z.object({ upload_id: z.uuid(), upload_url: z.url(), max_bytes: z.number() }),
  errors: ["rate_limit_unavailable", "forbidden_mode", "storage_limit_reached", "rate_limited"],
  meta: FOR_THE_BOX,
  run: async (actor) => {
    const link = await boxUploadLink(actor);
    return { data: link, text: `Upload ${link.upload_id} is waiting for its video.` };
  },
});

export const boxSubmitTool = defineTool({
  name: "box_submit",
  title: "Submit the post box",
  description:
    "Used by the Clip Dash box on screen when the person presses its button: creates the posts they put together. Every post waits for the person's approval, whatever this connection may do elsewhere; nothing is published by this call. One box makes its posts once: a repeated call returns the posts it already made.",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  write: true,
  input: CreatePostBody.safeExtend({ box_id: BoxId }),
  output: z.object({ box: BoxStateSchema, problems: z.array(IssueSchema), busy: z.boolean() }),
  errors: ["rate_limit_unavailable", "forbidden_mode", "rate_limited"],
  meta: FOR_THE_BOX,
  run: async (actor, { box_id, ...post }, { drawsBoxes }) => {
    const { created, ...made } = await submitBox(actor, box_id, post);
    const r = { ...made, problems: issuesFor(actor, made.problems) };
    // Only the press that made the posts may get what approving in the chat takes, and nobody gets it again.
    const room = MCP_MAX_DATA_BYTES - jsonBytes(r) - 1_000;
    const approval = created ? await privateMeta(actor, async () => {
      const review = await offerChatApproval(actor, box_id, drawsBoxes, room);
      return review && { approval: review };
    }) : {};
    const text = r.problems.length > 0
      ? `Nothing was created: ${count(r.problems.length, "problem")} for the person to fix in the box.`
      : r.busy ? "An earlier press of the button is still being handled."
      : stateText(r.box);
    return { data: r, text, ...boxMeta(approval) };
  },
});

export const boxStatusTool = defineTool({
  name: "box_status",
  title: "Check the post box",
  description: "Used by the Clip Dash box on screen: whether each post it made is waiting for approval, scheduled, posting, posted, failed or removed. get_post with the same id gives an assistant the full details.",
  annotations: READ_ONLY,
  write: false,
  input: z.strictObject({ box_id: BoxId }),
  output: BoxStateSchema,
  errors: [],
  meta: FOR_THE_BOX,
  run: async (actor, { box_id }) => {
    const box = await boxState(actor, box_id);
    return { data: box, text: stateText(box) };
  },
});

export const POST_BOX_TOOLS: AnyMcpTool[] = [openPostBoxTool, boxLoadTool, boxVideoTool, boxBoardsTool, boxUploadTool, boxSubmitTool, boxStatusTool];
