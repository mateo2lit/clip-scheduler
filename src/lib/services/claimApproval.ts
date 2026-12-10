// The posting worker's check, right after it claims a row, for an API or MCP post that skipped
// approval when it was created (skippedApproval). Such a post publishes on its own only while that
// is still allowed: the platform's publish mode for the team is still `auto`, and the key that
// created it still exists in the team, is not revoked or expired, and is still an `auto` key.
// Otherwise it goes back to pending_approval (as pendingAgain does) and the approver is emailed.
// On a ?retryFailed=1 run, a failed post that skipped approval is put back to failed untouched.
//
// Website rows and approved rows return "publish" without any query. A row without `source` (a
// database the Phase 1a migration has not reached yet) is a website row, so the worker cannot break
// on the new columns.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { publishModeFor } from "@/lib/apiV1/rollout";
// Leaf modules only, so the posting worker does not load the whole posts service.
import { notifyWithinLimit } from "./approvalEmail";
import { pendingAgain, rowNeedsChoices, skippedApproval, type PostRow } from "./postRows";

/** "publish": go on. Anything else: the worker does not publish the row in this run. */
export type ClaimDecision = "publish" | "pending_approval" | "left_failed" | "not_published";

type ClaimedRow = PostRow & { created_by_key_id?: string | null };
/** The row as the worker read it before its claim (the claim overwrote these). */
type BeforeClaim = { status?: string | null; last_error?: string | null; ig_container_created_at?: string | null };
type KeyRow = { id: string; name: string | null; mode: string | null; revoked_at: string | null; expires_at: string | null };

/** The key that created the row (in the row's team), or null when it is gone or cannot be read. */
async function creatingKey(row: ClaimedRow): Promise<KeyRow | null> {
  if (!row.created_by_key_id || !row.team_id) return null;
  const { data, error } = await supabaseAdmin
    .from("api_keys")
    .select("id, name, mode, revoked_at, expires_at")
    .eq("id", row.created_by_key_id)
    .eq("team_id", row.team_id)
    .maybeSingle<KeyRow>();
  // A failed lookup cannot confirm the key: the post waits for a person rather than going out.
  return error || !data ? null : data;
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
    .update({ status: "failed", last_error: before.last_error ?? null, ig_container_created_at: before.ig_container_created_at ?? null })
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
    .select("id, group_id, user_id");
  const moved = ((data ?? []) as Array<{ id: string; group_id: string | null; user_id: string | null }>)[0];
  if (error || !moved) {
    // Still "posting": never published, and the stuck-post sweep fails it later.
    console.error("[worker] could not send a post back to approval", row.id);
    return "not_published";
  }
  if (moved.group_id && moved.user_id) await notifyWithinLimit(moved.group_id, moved.user_id, keyName);
  return "pending_approval";
}

/**
 * Decides, after the claim, whether the worker may publish `row` (the row the claim returned).
 * `before` is the row as read before the claim; `retryFailed` is the run's ?retryFailed=1.
 */
export async function approvalAtClaim(row: ClaimedRow, before: BeforeClaim, retryFailed: boolean): Promise<ClaimDecision> {
  if (!skippedApproval(row)) return "publish";
  if (retryFailed && before.status === "failed") return backToFailed(row, before);
  const key = await creatingKey(row);
  const platformAuto = !!row.team_id && publishModeFor(row.provider, row.team_id) === "auto";
  if (platformAuto && isLiveAutoKey(key)) return "publish";
  return backToApproval(row, key?.name ?? null);
}
