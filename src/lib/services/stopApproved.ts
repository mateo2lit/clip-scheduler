// Stopping posts that were approved but have not gone out yet (the page the "Approved from Claude" email
// links to, /approve/<group>/stop). Only the person who connected an account sees and stops its posts,
// as when approving. Stopped posts are not deleted: they wait for approval again, with everything in them.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getPostUrl } from "@/lib/postLinks";
import { isUuid } from "@/lib/apiV1/parse";
import { accountDisplayName, type Platform } from "@/lib/apiV1/schemas";
import type { WebActor } from "@/lib/auth/actor";
import { audit, auditEntryFor } from "./audit";
import { groupNotFound } from "./posts";
import { POST_COLUMNS, pendingAgain, rowNeedsChoices, type PostRow } from "./postRows";

/** scheduled: can still be stopped. going_out: too late to stop. */
export type ApprovedState = "scheduled" | "going_out" | "posted" | "failed" | "waiting";
export type ApprovedPost = { post_id: string; platform: Platform; account: string; title: string; scheduled_for: string | null; state: ApprovedState; post_url: string | null };
export type ApprovedView = { group_id: string; posts: ApprovedPost[] };

const STATES: Record<string, ApprovedState> = { scheduled: "scheduled", posting: "going_out", ig_processing: "going_out", posted: "posted", failed: "failed", pending_approval: "waiting" };
type Account = { id: string; provider: string; label: string | null; profile_name: string | null };

/** The group's posts that came from an AI app or the API, on accounts this person connected; else group_not_found. */
async function ownPosts(web: WebActor, groupId: string): Promise<{ rows: PostRow[]; accounts: Map<string, Account> }> {
  if (!isUuid(groupId)) throw groupNotFound(groupId);
  const found = await supabaseAdmin.from("scheduled_posts").select(POST_COLUMNS).eq("group_id", groupId).eq("team_id", web.teamId).in("source", ["api", "mcp"])
    .order("created_at", { ascending: true }).order("id", { ascending: true });
  if (found.error) throw new Error(`approved posts lookup failed: ${found.error.code ?? ""}`.trim());
  const rows = (found.data ?? []) as unknown as PostRow[];
  const ids = [...new Set(rows.map((r) => r.platform_account_id).filter((x): x is string => !!x))];
  const accounts = new Map<string, Account>();
  if (ids.length > 0) {
    const mine = await supabaseAdmin.from("platform_accounts").select("id, provider, label, profile_name").eq("user_id", web.userId).eq("team_id", web.teamId).in("id", ids);
    if (mine.error) throw new Error(`approved accounts lookup failed: ${mine.error.code ?? ""}`.trim());
    for (const a of (mine.data ?? []) as Account[]) accounts.set(a.id, a);
  }
  const own = rows.filter((r) => r.platform_account_id && accounts.has(r.platform_account_id));
  if (own.length === 0) throw groupNotFound(groupId);
  return { rows: own, accounts };
}

export async function getApprovedView(web: WebActor, groupId: string): Promise<ApprovedView> {
  const { rows, accounts } = await ownPosts(web, groupId);
  return {
    group_id: groupId,
    posts: rows.map((r) => ({
      post_id: r.id,
      platform: r.provider as Platform,
      account: accountDisplayName(accounts.get(r.platform_account_id!)!),
      title: (r.title || r.description || "").slice(0, 140),
      scheduled_for: r.scheduled_for,
      state: STATES[r.status] ?? "failed",
      post_url: r.status === "posted" ? getPostUrl(r.provider, r.platform_post_id ?? null, { youtubeIsShort: r.youtube_settings?.is_short === true }) : null,
    })),
  };
}

/** Which of these connected apps made posts that are approved and still to go out (Settings says so). Only once the sign-in script has run. */
export async function withApprovedPosts(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { data, error } = await supabaseAdmin.from("scheduled_posts").select("created_by_connection_id").in("created_by_connection_id", ids).eq("status", "scheduled").not("approved_at", "is", null);
  if (error) throw new Error(`approved posts lookup failed: ${error.code ?? ""}`.trim());
  return new Set(((data ?? []) as Array<{ created_by_connection_id: string }>).map((p) => p.created_by_connection_id));
}

/** Sends every one of them that is still only scheduled back to waiting for approval. One the publisher has just taken is left alone and shown as going out. */
export async function stopApproved(web: WebActor, groupId: string): Promise<ApprovedView & { stopped: number }> {
  const { rows } = await ownPosts(web, groupId);
  const nowIso = new Date().toISOString();
  let stopped = 0;
  for (const row of rows.filter((r) => r.status === "scheduled")) {
    const { data, error } = await supabaseAdmin.from("scheduled_posts").update(pendingAgain(row, nowIso, rowNeedsChoices(row)))
      .eq("id", row.id).eq("team_id", web.teamId).eq("platform_account_id", row.platform_account_id!).eq("status", "scheduled").select("id");
    if (error) throw new Error(`stopping a post failed: ${error.code ?? ""}`.trim());
    stopped += (data ?? []).length;
  }
  if (stopped > 0) await audit(auditEntryFor(web, "group_stopped", "ok", { type: "post_group", id: groupId }, `${stopped} post${stopped === 1 ? "" : "s"} stopped, waiting for approval again`));
  return { ...(await getApprovedView(web, groupId)), stopped };
}
