// One status for a group of posts on the Scheduled page. Import-free: the page is a client component.

export type ScheduledGroupStatus = "pending_approval" | "scheduled" | "posting" | "failed" | "partial_failure";

/**
 * A group with any post waiting for approval is waiting for approval (it is never shown as
 * scheduled, posting or failed); otherwise all failed is failed, some failed is a partial failure,
 * any posting is posting, and the rest is scheduled.
 */
export function scheduledGroupStatus(statuses: string[]): ScheduledGroupStatus {
  if (statuses.some((s) => s === "pending_approval")) return "pending_approval";
  if (statuses.every((s) => s === "failed")) return "failed";
  if (statuses.some((s) => s === "failed")) return "partial_failure";
  if (statuses.some((s) => s === "posting" || s === "ig_processing")) return "posting";
  return "scheduled";
}

/**
 * Whether the signed-in user may approve the group: one of its posts waiting for approval is on an
 * account they connected (`ownAccountIds`, the ids of their own accounts in the team; null while
 * unknown). Who made the post does not matter. Everyone else sees that it waits, without the
 * approve link.
 */
export function canApproveGroup(
  posts: ReadonlyArray<{ status: string; platform_account_id?: string | null }>,
  ownAccountIds: ReadonlyArray<string> | null,
): boolean {
  return !!ownAccountIds && posts.some((p) => p.status === "pending_approval" && !!p.platform_account_id && ownAccountIds.includes(p.platform_account_id));
}

/**
 * The ids of the signed-in user's own accounts from a `GET /api/platform-accounts` body (accounts
 * marked `own`). Null for anything else (a failed or malformed answer): the approve button is then
 * hidden, and the emailed link still works.
 */
export function ownAccountIdsFrom(body: unknown): string[] | null {
  if (!body || typeof body !== "object" || (body as { ok?: unknown }).ok !== true) return null;
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) return null;
  return data
    .filter((a): a is { id: string; own: true } => !!a && typeof a === "object" && a.own === true && typeof a.id === "string")
    .map((a) => a.id);
}

/** The cancel confirmation: posts waiting for approval are deleted, not "cancelled". */
export function cancelConfirmText(statuses: string[]): string {
  const many = statuses.length > 1;
  if (statuses.some((s) => s === "pending_approval")) {
    return many ? "Delete these posts that are waiting for approval?" : "Delete this post that is waiting for approval?";
  }
  return many ? "Cancel these scheduled posts?" : "Cancel this scheduled post?";
}

/** How many groups the rows make (a row without a group is its own). */
export function groupCount(rows: ReadonlyArray<{ id: string; group_id: string | null }>): number {
  return new Set(rows.map((r) => r.group_id || r.id)).size;
}

/** Any failed post needs attention, even in a group that also waits for approval. */
export function needsAttention(statuses: string[]): boolean {
  return statuses.some((s) => s === "failed");
}

export const WAITING_SECTION_LABEL = "Waiting for approval";

/** A group waiting for approval whose time has passed: it goes out only once approved, not "soon". */
export function overdueWaiting(status: string, scheduledFor: string, nowMs: number): boolean {
  const at = Date.parse(scheduledFor);
  return status === "pending_approval" && Number.isFinite(at) && at < nowMs;
}
