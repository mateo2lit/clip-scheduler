// Approving a box's posts inside the chat (tool: src/lib/mcp/tools/postBoxApprove.ts).
//
// No chat app can prove that a person pressed the button, and Anthropic says so. What stands in the way
// of an assistant approving by itself, all of it checked here at the moment of approval:
// - the person switched this on for this one connection, signed in on clipdash.org (off by default);
// - it is a signed-in app whose every address is on claude.ai, claude.com or chatgpt.com, never an API key
//   and never an app on the person's own computer (oauth/chatApproval.ts);
// - a ticket: random, 15 minutes, one use, for one person, workspace, connection and post group and the
//   exact screen shown. It leaves this server once, in the _meta of the answer that made the posts, and
//   is stored only as a hash. Nothing ever gives out another one: without it the button opens our website;
// - everything the approval page checks (approveGroup).
// What is left is caught afterwards: an email at once, and five minutes for posts that go out right away.
import { randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { accountText, failureOf, settingsList } from "@/lib/approvalForm";
import { sendApprovedInChatEmail } from "@/lib/email";
import { isApiError } from "@/lib/apiV1/errors";
import type { Platform } from "@/lib/apiV1/schemas";
import { stopUrl } from "@/lib/apiV1/urls";
import type { Actor, WebActor } from "@/lib/auth/actor";
import { chatApprovalAllowed } from "@/lib/oauth/chatApproval";
import { dbFailure } from "@/lib/oauth/db";
import { sha256 } from "@/lib/oauth/tokens";
import { approveGroup, getApprovalView, type ApprovalRowView, type ApprovalView } from "./approvals";

const TICKET_MS = 15 * 60_000;
/** Nothing approved in a chat goes out sooner than this, so that stopping it means something. */
export const CHAT_HOLD_MS = 5 * 60_000;
const EMAIL_WAIT_MS = 5_000;
const TICKET_FORMAT = /^cd_cat_[A-Za-z0-9_-]{43}$/;

/** One post as the box shows it before the button works: exactly what will be sent, from our own data. */
export type ReviewPost = {
  post_id: string;
  platform: Platform;
  /** The account's real name. For the box only. */
  account: string;
  title: string | null;
  caption: string;
  /** Null, or sooner than hold_minutes after the approval: it goes out then instead. */
  scheduled_for: string | null;
  settings: Array<{ label: string; value: string }>;
  /** Why this one can't be approved in the chat and stays for the approval page; null when it can. */
  finish_on_site: string | null;
};
export type ChatReview = {
  ticket: string;
  expires_at: string;
  /** Of everything shown (shownVersion), not only of the posts as stored. */
  content_version: string;
  hold_minutes: number;
  /** A short-lived address for the box's player: without a video that plays there is no approving in the chat. */
  video: { url: string };
  posts: ReviewPost[];
};

/** The person behind a signed-in app, for the approval page's own functions, which see only what that person may approve. */
const personOf = (actor: Actor): WebActor => ({
  kind: "web", userId: actor.userId, teamId: actor.teamId, role: actor.role, ip: actor.ip, userAgent: actor.userAgent, requestId: actor.requestId, channel: actor.channel,
});

const LOOK_ON_SITE = "This one needs a look on ClipDash";

/** Anything the approval page would still ask, or could not approve, goes there. TikTok always does: its rules want its own screen. */
function whyOnSite(row: ApprovalRowView, actor: Actor): string | null {
  if (row.platform === "tiktok") return "Finish TikTok on ClipDash";
  if (!row.upload_id || row.unavailable_reason || row.published_text.will_fail) return LOOK_ON_SITE;
  // The box can't show a cover image, so it was not part of what the person saw.
  if (row.cover_url || row.cover_unavailable) return LOOK_ON_SITE;
  if (row.needs.includes("privacy_status") && row.suggested.privacy_status === undefined) return "Choose who can watch it on ClipDash";
  if (row.needs.includes("made_for_kids") && row.suggested.made_for_kids === undefined) return "Say on ClipDash whether it is made for kids";
  if (row.needs.includes("board_id") && !row.suggested.board) return "Choose the board on ClipDash";
  // Taken off this connection in Settings since the post was made.
  if (actor.allowedAccountIds !== null && !actor.allowedAccountIds.includes(row.account.id)) return LOOK_ON_SITE;
  return null;
}

/** What the person chose in the box, as the approval page's own choices. */
function choicesOf(row: ApprovalRowView): Record<string, unknown> | null {
  if (row.platform === "youtube") return { youtube: { privacy_status: row.suggested.privacy_status, made_for_kids: row.suggested.made_for_kids } };
  if (row.platform === "pinterest") return { pinterest: { board_id: row.suggested.board!.id } };
  return null;
}

const PRIVACY = { public: "Public", unlisted: "Unlisted", private: "Private" } as const;

function reviewPost(row: ApprovalRowView, actor: Actor): ReviewPost {
  const s = row.suggested;
  return {
    post_id: row.post_id,
    platform: row.platform,
    account: accountText(row.account),
    title: row.published_text.title,
    caption: row.published_text.caption,
    scheduled_for: row.scheduled_for,
    settings: [
      ...(s.privacy_status ? [{ label: "Who can watch", value: PRIVACY[s.privacy_status] }] : []),
      ...(typeof s.made_for_kids === "boolean" ? [{ label: "Made for kids", value: s.made_for_kids ? "Yes" : "No" }] : []),
      ...(s.board ? [{ label: "Board", value: s.board.name || s.board.id }] : []),
      ...settingsList(row, { locale: "en" }),
      ...(row.ai_generated ? [{ label: "Labelled as AI-generated", value: "Yes" }] : []),
    ],
    finish_on_site: whyOnSite(row, actor),
  };
}

/**
 * What the person sees, and a hash of it: every post with its text, account, time and settings, whether
 * it is approved here or stays for the website, and the stored content behind it (the video file too).
 * Worked out again at the press. Anything else than the same hash approves nothing: what can change in
 * between is not only the posts, but also what Pinterest answers or what this connection may use.
 */
function shown(view: ApprovalView, actor: Actor): { posts: ReviewPost[]; version: string } {
  const posts = view.rows.map((r) => reviewPost(r, actor));
  return { posts, version: sha256(JSON.stringify([view.content_version, posts])).slice(0, 32) };
}

const errorWords = (e: unknown) => (isApiError(e) ? e.code : e instanceof Error ? e.message : "");

/**
 * What the box needs to offer approving in the chat, for posts that were made a moment ago by this very
 * request; null when this connection may not, or when every post has to be finished on the website.
 * A failure here only means that the button opens the website, so it never fails the posts.
 */
export async function offerChatApproval(actor: Actor, groupId: string, drawsBoxes: boolean | null, maxBytes: number): Promise<ChatReview | null> {
  if (drawsBoxes !== true || actor.kind !== "oauth" || !actor.connectionId) return null;
  try {
    if (!(await chatApprovalAllowed(actor))) return null;
    const view = await getApprovalView(personOf(actor), groupId);
    const { posts, version } = shown(view, actor);
    if (posts.every((p) => p.finish_on_site !== null) || !view.upload?.preview_url) return null;
    // Too long to show whole: then nobody can have seen it whole either.
    if (Buffer.byteLength(JSON.stringify(posts)) > maxBytes) return null;
    const ticket = `cd_cat_${randomBytes(32).toString("base64url")}`;
    const expires_at = new Date(Date.now() + TICKET_MS).toISOString();
    const { error } = await supabaseAdmin.from("oauth_chat_tickets").insert({
      ticket_hash: sha256(ticket), user_id: actor.userId, team_id: actor.teamId, connection_id: actor.connectionId, group_id: groupId, content_version: version, expires_at,
    });
    if (error) throw dbFailure("chat ticket", error);
    return { ticket, expires_at, content_version: version, hold_minutes: CHAT_HOLD_MS / 60_000, video: { url: view.upload.preview_url }, posts };
  } catch (e) {
    console.error("[chat approval] not offered", errorWords(e));
    return null;
  }
}

/**
 * not_allowed: this connection may not approve (any more). ticket: missing, used, expired or for
 * something else. changed: the posts are not what was shown. refused: one of the approval page's own checks.
 */
export type ChatRefusal = "not_allowed" | "ticket" | "changed" | "refused";
export type ChatApproval =
  /** `approved`: how many posts. `emailed`: the notice with the way to stop them was accepted for sending. */
  | { ok: true; approved: number; emailed: boolean; stop_url: string }
  /** `detail` can name an account: for the box only. */
  | { ok: false; reason: ChatRefusal; detail: string | null };

/** Approves what the ticket was made for: the posts shown as included, exactly as shown. Every refusal leaves the posts waiting for the approval page. */
export async function approveInChat(actor: Actor, groupId: string, ticket: string, shownVersion: string): Promise<ChatApproval> {
  const refuse = (reason: ChatRefusal, detail: string | null = null): ChatApproval => ({ ok: false, reason, detail });
  if (!(await chatApprovalAllowed(actor))) return refuse("not_allowed");
  if (!TICKET_FORMAT.test(ticket)) return refuse("ticket");
  // Uses the ticket up, in one statement that also asks again whether the person still allows this and
  // the connection still lives. From here on a refusal means the website.
  const { data, error } = await supabaseAdmin.rpc("oauth_chat_ticket_claim", {
    p_ticket_hash: sha256(ticket), p_user_id: actor.userId, p_team_id: actor.teamId, p_connection_id: actor.connectionId, p_upload_id: null, p_group_id: groupId, p_content_version: shownVersion,
  });
  if (error) throw dbFailure("chat ticket claim", error);
  if (data !== true) return refuse("ticket");

  const person = personOf(actor);
  let rows: ApprovalRowView[];
  let times: Record<string, string>;
  try {
    const view = await getApprovalView(person, groupId);
    const now = shown(view, actor);
    if (now.version !== shownVersion) return refuse("changed");
    const included = new Set(now.posts.filter((p) => p.finish_on_site === null).map((p) => p.post_id));
    rows = view.rows.filter((r) => included.has(r.post_id));
    const choices = Object.fromEntries(rows.flatMap((r) => { const c = choicesOf(r); return c ? [[r.post_id, c]] : []; }));
    const result = await approveGroup(person, groupId, { content_version: view.content_version, post_ids: rows.map((r) => r.post_id), choices }, { by: actor, holdMs: CHAT_HOLD_MS });
    times = result.scheduled_for;
  } catch (e) {
    if (!isApiError(e)) throw e;
    // In the approval page's own words.
    const failure = failureOf(e.status, { error: { code: e.code, message: e.message, details: e.details } });
    return failure.kind === "message" ? refuse("refused", failure.message) : refuse("changed");
  }
  const stop_url = stopUrl(groupId);
  const emailed = await tellThePerson(actor, rows.map((r) => ({ platform: r.platform, account: accountText(r.account), goesOutAt: times[r.post_id] })), stop_url);
  return { ok: true, approved: rows.length, emailed, stop_url };
}

/** The email that says what was just approved and where to stop it. False when it was not accepted in time; the approval stands. */
async function tellThePerson(actor: Actor, targets: Array<{ platform: string; account: string; goesOutAt: string }>, url: string): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const send = (async () => {
    const { data } = await supabaseAdmin.auth.admin.getUserById(actor.userId);
    const to = data?.user?.email;
    return to ? await sendApprovedInChatEmail(to, { appName: actor.keyName ?? "your AI app", targets, stopUrl: url }) : false;
  })().catch(() => {
    console.error("[chat approval] email not sent");
    return false;
  });
  const late = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), EMAIL_WAIT_MS); });
  try {
    return (await Promise.race([send, late])) === true;
  } finally {
    clearTimeout(timer);
  }
}
