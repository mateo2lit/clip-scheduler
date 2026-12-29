// The posting worker's check, right after it claims a row, for an API or MCP post that skipped
// approval when it was created (skippedApproval). Such a post publishes on its own only while that
// is still allowed: the team is still enabled for the API (API_ACCESS_TEAM_IDS), the platform's
// publish mode for the team is still `auto`, the key that created it still exists in the team, is
// not revoked or expired, and is still an `auto` key, and the post's account is still one that key
// may use: connected (in the team) by the key's user, and inside its allow-list (null = all of that
// user's accounts, [] = none). Otherwise it goes back to pending_approval (as pendingAgain does) and
// the person who connected its account is emailed.
// A post made by a connected AI app is held to the same rules, with its connection in the key's place.
// On a ?retryFailed=1 run, a failed post that skipped approval is put back to failed untouched.
//
// Website rows and approved rows return "publish" without any query. A row without `source` (a
// database the Phase 1a migration has not reached yet) is a website row, so the worker cannot break
// on the new columns.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isApiEnabledForTeam, publishModeFor } from "@/lib/apiV1/rollout";
import { signInEnabled } from "@/lib/oauth/config";
// Leaf modules only, so the posting worker does not load the whole posts service.
import { notifyWithinLimit } from "./approvalEmail";
import { pendingAgain, rowNeedsChoices, skippedApproval, type PostRow } from "./postRows";

/** "publish": go on. Anything else: the worker does not publish the row in this run. */
export type ClaimDecision = "publish" | "pending_approval" | "left_failed" | "not_published";

type ClaimedRow = PostRow & { created_by_key_id?: string | null; created_by_connection_id?: string | null };
/** The row as the worker read it before its claim (the claim overwrote these). */
type BeforeClaim = {
  status?: string | null;
  last_error?: string | null;
  /** The platform's id for an upload it already holds: Retry then checks on it instead of sending the video again. */
  ig_container_id?: string | null;
  ig_container_created_at?: string | null;
};
type KeyRow = {
  id: string;
  user_id: string | null;
  name: string | null;
  mode: string | null;
  revoked_at: string | null;
  expires_at: string | null;
  allowed_account_ids: string[] | null;
};
type AccountOwner = { id: string; user_id: string | null; team_id: string | null };

/** The key that created the row (in the row's team), or null when it is gone or cannot be read. */
async function creatingKey(row: ClaimedRow): Promise<KeyRow | null> {
  if (!row.created_by_key_id || !row.team_id) return null;
  const { data, error } = await supabaseAdmin
    .from("api_keys")
    .select("id, user_id, name, mode, revoked_at, expires_at, allowed_account_ids")
    .eq("id", row.created_by_key_id)
    .eq("team_id", row.team_id)
    .maybeSingle<KeyRow>();
  // A failed lookup cannot confirm the key: the post waits for a person rather than going out.
  return error || !data ? null : data;
}

/**
 * The connected AI app that created the row, in the shape of a key; null when it is gone, blocked or
 * cannot be read, or while signing in is switched off. A row made before the sign-in script ran has no
 * created_by_connection_id, so this is then never asked.
 */
async function creatingConnection(row: ClaimedRow): Promise<KeyRow | null> {
  if (!row.created_by_connection_id || !row.team_id || !signInEnabled()) return null;
  const { data, error } = await supabaseAdmin
    .from("oauth_connections")
    .select("id, user_id, client_id, client_name, mode, revoked_at, expires_at, allowed_account_ids")
    .eq("id", row.created_by_connection_id)
    .eq("team_id", row.team_id)
    .maybeSingle<Omit<KeyRow, "name"> & { client_id: string; client_name: string }>();
  if (error || !data) return null;
  const app = await supabaseAdmin.from("oauth_clients").select("blocked_at").eq("client_id", data.client_id).maybeSingle<{ blocked_at: string | null }>();
  if (app.error || !app.data || app.data.blocked_at) return null;
  // An allow-list is always there; a missing one means none, never all.
  return { ...data, name: data.client_name, allowed_account_ids: data.allowed_account_ids ?? [] };
}

/** Whoever made the row: a key or a connected app. A row that names both cannot be confirmed. */
function creator(row: ClaimedRow): Promise<KeyRow | null> {
  if (row.created_by_connection_id) return row.created_by_key_id ? Promise.resolve(null) : creatingConnection(row);
  return creatingKey(row);
}

/** Who connected the row's account (in the row's team), or null when it is gone or cannot be read. */
async function accountOwner(row: ClaimedRow): Promise<AccountOwner | null> {
  if (!row.platform_account_id || !row.team_id) return null;
  const { data, error } = await supabaseAdmin
    .from("platform_accounts")
    .select("id, user_id, team_id")
    .eq("id", row.platform_account_id)
    .eq("team_id", row.team_id)
    .maybeSingle<AccountOwner>();
  // As with the key: what cannot be confirmed waits for a person.
  return error || !data ? null : data;
}

/** The key may still use the row's account: its own user connected it, and the allow-list (if any) names it. */
function keyMayUse(key: KeyRow, account: AccountOwner | null): boolean {
  if (!account || !key.user_id || account.user_id !== key.user_id) return false;
  return key.allowed_account_ids == null || key.allowed_account_ids.includes(account.id);
}

/** Not revoked, not expired (an unparseable expiry counts as expired, as elsewhere), and `auto`. */
function isLiveAutoKey(key: KeyRow | null): boolean {
  if (!key || key.revoked_at) return false;
  if (key.expires_at != null && !(Date.parse(key.expires_at) > Date.now())) return false;
  return key.mode === "auto";
}

/** Puts the claimed row back as it was before the claim (failed, with its error). */
async function backToFailed(row: ClaimedRow, before: BeforeClaim): Promise<ClaimDecision> {
  const { data, error } = await supabaseAdmin
    .from("scheduled_posts")
    .update({
      status: "failed",
      last_error: before.last_error ?? null,
      ig_container_created_at: before.ig_container_created_at ?? null,
      ...(before.ig_container_id ? { ig_container_id: before.ig_container_id } : {}),
    })
    .eq("id", row.id)
    .eq("status", "posting")
    .select("id");
  if (error || !data || data.length === 0) {
    console.error("[worker] could not put an unapproved post back to failed", row.id);
    return "not_published";
  }
  return "left_failed";
}

/** Sends the claimed row back to approval and emails the person who connected its account. */
async function backToApproval(row: ClaimedRow, keyName: string | null): Promise<ClaimDecision> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from("scheduled_posts")
    .update(pendingAgain(row, nowIso, rowNeedsChoices(row)))
    .eq("id", row.id)
    .eq("status", "posting")
    .select("id, group_id");
  const moved = ((data ?? []) as Array<{ id: string; group_id: string | null }>)[0];
  if (error || !moved) {
    // Still "posting": never published, and the stuck-post sweep fails it later.
    console.error("[worker] could not send a post back to approval", row.id);
    return "not_published";
  }
  if (moved.group_id) await notifyWithinLimit(moved.group_id, keyName);
  return "pending_approval";
}

/**
 * Decides, after the claim, whether the worker may publish `row` (the row the claim returned).
 * `before` is the row as read before the claim; `retryFailed` is the run's ?retryFailed=1.
 */
export async function approvalAtClaim(row: ClaimedRow, before: BeforeClaim, retryFailed: boolean): Promise<ClaimDecision> {
  if (!skippedApproval(row)) return "publish";
  if (retryFailed && before.status === "failed") return backToFailed(row, before);
  const [key, account] = await Promise.all([creator(row), accountOwner(row)]);
  const teamOn = !!row.team_id && isApiEnabledForTeam(row.team_id);
  const platformAuto = !!row.team_id && publishModeFor(row.provider, row.team_id) === "auto";
  if (teamOn && platformAuto && isLiveAutoKey(key) && keyMayUse(key!, account)) return "publish";
  return backToApproval(row, key?.name ?? null);
}
