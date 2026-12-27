// What the Clip Dash box in a chat does on the server (tools: src/lib/mcp/tools/postBox.ts).
//
// The box only ever prepares posts: submitBox makes them wait for approval, whatever the key's mode
// and the platforms allow. Approving inside the chat is a later step; it would be a function of its
// own next to these (see "In-chat approval" at the end), never a change to submitBox.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getUploadsBucket } from "@/lib/uploadsBucket";
import { apiError, isApiError, type Issue } from "@/lib/apiV1/errors";
import { accountDisplayName, type CreatePostInput } from "@/lib/apiV1/schemas";
import type { PostGroupView, PostView, UploadView } from "@/lib/apiV1/responses";
import { requireMode, type Actor } from "@/lib/auth/actor";
import { NEUTRAL_NAME_PLATFORMS } from "@/lib/apiV1/accountNames";
import { readPinterestList } from "@/lib/pinterestBoards";
import { boxIsOpen } from "@/lib/postBox/boxId";
import { loadActorAccounts } from "./accounts";
import { MAX_UPLOAD_BYTES, storageUsage } from "./limits";
import { createPost, getPostGroup, validatePost } from "./posts";
import { createUploadTicket, getUpload } from "./uploadTickets";

// ---- What became of a box ----

export type BoxPostState = "waiting" | "scheduled" | "posting" | "posted" | "failed" | "removed";
export type BoxPost = Pick<PostView, "id" | "platform" | "account_id" | "scheduled_for" | "post_url" | "error"> & { state: BoxPostState };
/**
 * open: it can still make its posts. submitted: it made them (`posts`). removed: it made them and they
 * are gone (rejected, cancelled or never approved). expired: too old, or not one of our boxes.
 */
export type BoxState = { state: "open" | "submitted" | "removed" | "expired"; approval_url: string | null; posts: BoxPost[] };

const POST_STATES: Record<PostView["status"], BoxPostState> = {
  pending_approval: "waiting", scheduled: "scheduled", posting: "posting", processing: "posting", posted: "posted", failed: "failed", draft: "waiting",
};

function submitted(group: PostGroupView): BoxState {
  return {
    state: "submitted",
    approval_url: group.approval_url,
    posts: group.posts.map((p) => ({
      id: p.id, platform: p.platform, account_id: p.account_id, scheduled_for: p.scheduled_for, post_url: p.post_url, error: p.error, state: POST_STATES[p.status],
    })),
  };
}

const NOTHING = { approval_url: null, posts: [] };

/** Whether a post group with this id exists for anyone, or once existed in this team. */
async function groupTrace(actor: Actor, groupId: string): Promise<"exists" | "gone" | "never"> {
  // Creating a group is always logged, after its posts are written, and the log is kept longer than a
  // box stays open. So the log is read first: logged and no posts then means they are gone, never that
  // they are just being written.
  const log = await supabaseAdmin.from("api_audit_log").select("id")
    .eq("team_id", actor.teamId).eq("action", "post_created").eq("target_type", "post_group").eq("target_id", groupId).limit(1);
  if (log.error) throw new Error(`box history lookup failed: ${log.error.code ?? ""}`.trim());
  const rows = await supabaseAdmin.from("scheduled_posts").select("id").eq("group_id", groupId).limit(1);
  if (rows.error) throw new Error(`box posts lookup failed: ${rows.error.code ?? ""}`.trim());
  if ((rows.data ?? []).length > 0) return "exists";
  return (log.data ?? []).length > 0 ? "gone" : "never";
}

async function visibleGroup(actor: Actor, boxId: string): Promise<PostGroupView | null> {
  try {
    return await getPostGroup(actor, boxId);
  } catch (e) {
    if (isApiError(e) && e.code === "group_not_found") return null;
    throw e;
  }
}

/** What this box did so far, read from the posts themselves, so an old chat shows today's state. */
export async function boxState(actor: Actor, boxId: string): Promise<BoxState> {
  const group = await visibleGroup(actor, boxId);
  if (group) return submitted(group);
  const trace = await groupTrace(actor, boxId);
  if (trace === "gone") return { state: "removed", ...NOTHING };
  if (trace === "never") return { state: boxIsOpen(boxId) ? "open" : "expired", ...NOTHING };
  // Written between the two looks, or posts this caller may not see. Those read as an unknown box.
  const now = await visibleGroup(actor, boxId);
  return now ? submitted(now) : { state: "expired", ...NOTHING };
}

// ---- Submitting ----

/**
 * `box.state` "submitted": the posts exist, from this call or an earlier one. Otherwise nothing was
 * made: `problems` is what the person has to change, with the request's paths ("targets.0.title"), and
 * `busy` means an earlier click is still being handled (ask boxState again in a moment).
 */
export type SubmitResult = { box: BoxState; problems: Issue[]; busy: boolean };

const RUNNING_CODES = ["idempotency_in_progress", "idempotency_conflict"];

/**
 * Makes the box's posts, once, and always waiting for approval. A second click, a second copy of the
 * box or a reload gets the state of the posts already made.
 */
export async function submitBox(actor: Actor, boxId: string, input: CreatePostInput): Promise<SubmitResult> {
  requireMode(actor, "create posts");
  const answer = (box: BoxState, over: Partial<SubmitResult> = {}): SubmitResult => ({ box, problems: [], busy: false, ...over });
  const before = await boxState(actor, boxId);
  if (before.state !== "open") return answer(before);

  // Every problem at once: createPost alone stops at the first.
  const check = await validatePost(actor, input);
  if (!check.valid) return answer(before, { problems: [...check.errors, ...check.targets.flatMap((t) => t.errors)] });
  try {
    await createPost(actor, input, { idempotencyKey: `box:${boxId}`, source: "mcp", groupId: boxId, alwaysApproval: true });
  } catch (e) {
    if (!isApiError(e) || !RUNNING_CODES.includes(e.code)) throw e;
    // Another click with this box is creating them, with the same or other choices: the first one counts.
    const now = await boxState(actor, boxId);
    return answer(now, { busy: now.state === "open" });
  }
  const after = await boxState(actor, boxId);
  // Made by an earlier click and gone since: the stored answer says "created", the database says no.
  return answer(after.state === "open" ? { state: "removed", ...NOTHING } : after);
}

// ---- The video ----

const PREVIEW_SECONDS = 900;

/** The upload, and a short-lived address for the box's own player (null while it can't be played). Never logged. */
export async function boxVideo(actor: Actor, uploadId: string): Promise<{ upload: UploadView; previewUrl: string | null; previewSeconds: number }> {
  const upload = await getUpload(actor, uploadId);
  const none = { upload, previewUrl: null, previewSeconds: PREVIEW_SECONDS };
  if (!upload.usable) return none;
  const { data, error } = await supabaseAdmin.from("uploads").select("bucket, file_path").eq("id", upload.id).eq("team_id", actor.teamId)
    .maybeSingle<{ bucket: string | null; file_path: string | null }>();
  if (error) throw new Error(`box video lookup failed: ${error.code ?? ""}`.trim());
  if (!data?.file_path) return none;
  const signed = await supabaseAdmin.storage.from(data.bucket || getUploadsBucket()).createSignedUrl(data.file_path, PREVIEW_SECONDS);
  return { ...none, previewUrl: signed.error ? null : (signed.data?.signedUrl ?? null) };
}

/** An upload link for a video nobody has named yet: up to 1 GB, or what is left of the storage. */
export async function boxUploadLink(actor: Actor): Promise<{ upload_id: string; upload_url: string; max_bytes: number }> {
  requireMode(actor, "create uploads");
  const storage = await storageUsage(actor.teamId, actor.plan);
  const left = storage.limit_bytes - storage.used_bytes - storage.reserved_bytes;
  // With nothing left the full size is asked for, and refused with the usual message about storage.
  const size = left > 0 ? Math.min(left, MAX_UPLOAD_BYTES) : MAX_UPLOAD_BYTES;
  const day = new Date().toISOString().slice(0, 10);
  const ticket = await createUploadTicket(actor, { filename: `New video ${day}.mp4`, size_bytes: size, content_type: "video/mp4" });
  return { upload_id: ticket.id, upload_url: ticket.browser_upload_url, max_bytes: size };
}

// ---- What only the person may see (src/lib/mcp/ui/trust.ts decides whether it is sent at all) ----

/** The real names of accounts the assistant only knows by a neutral name, by account id. */
export async function privateAccountNames(actor: Actor): Promise<Record<string, string>> {
  const rows = (await loadActorAccounts(actor)).filter((a) => NEUTRAL_NAME_PLATFORMS.includes(a.provider));
  return Object.fromEntries(rows.map((a) => [a.id, accountDisplayName(a)]));
}

export type BoxBoards = { boards: Array<{ id: string; name: string }>; more: boolean };

/** One of the actor's own Pinterest accounts' boards; null when Pinterest did not answer. */
export async function privateBoards(actor: Actor, accountId: string): Promise<BoxBoards | null> {
  const account = (await loadActorAccounts(actor)).find((a) => a.id === accountId && a.provider === "pinterest");
  if (!account) throw apiError("account_not_allowed", { account_id: accountId });
  const { data, error } = await supabaseAdmin.from("platform_accounts").select("access_token").eq("id", account.id).eq("team_id", actor.teamId).eq("user_id", actor.userId)
    .maybeSingle<{ access_token: string | null }>();
  if (error) throw new Error(`box boards lookup failed: ${error.code ?? ""}`.trim());
  if (!data?.access_token) return null;
  try {
    const list = await readPinterestList("boards", data.access_token);
    return { boards: list.items.map((b) => ({ id: b.id, name: String(b.name ?? "") })), more: list.truncated };
  } catch {
    return null;
  }
}

// ---- In-chat approval (not built) ----
// box_approve would take { box_id, ticket, content_version, choices } and, after its own checks
// (a signed-in app never an API key, the person's switch, a one-use ticket sent only in a result's
// _meta), call approveGroup in approvals.ts for the group `box_id`. submitBox stays as it is: the
// posts exist and wait first, so a refused or expired ticket always leaves the approval page.
