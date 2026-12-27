/**
 * One status for a post that goes to several platforms (one scheduled_posts row each), and what
 * the list pages do with groups waiting for approval.
 * Import-free so it can be unit-tested standalone (scripts/test-post-group-status.mjs).
 */
export type GroupStatus = "pending_approval" | "failed" | "partial_failure" | "posting" | "scheduled" | "posted";

/**
 * A group with any post waiting for approval is waiting for approval (the pages still list a
 * failure in it on its own line). Otherwise the worst case wins, so a failure is never hidden behind a platform
 * that went through.
 */
export function computeGroupStatus(posts: { status: string }[]): GroupStatus {
  const has = (...wanted: string[]) => posts.some((p) => wanted.includes(p.status));
  if (has("pending_approval")) return "pending_approval";
  if (posts.length > 0 && posts.every((p) => p.status === "failed")) return "failed";
  if (has("failed")) return "partial_failure";
  if (has("posting", "ig_processing")) return "posting";
  if (posts.length > 0 && posts.every((p) => p.status === "posted")) return "posted";
  return "scheduled";
}

/** When the group shows: the time of a row still waiting (to post, or for approval), otherwise its first row's time. */
export function groupScheduledFor(posts: { status: string; scheduled_for: string }[]): string {
  return (posts.find((p) => p.status === "scheduled" || p.status === "pending_approval") ?? posts[0]).scheduled_for;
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

export const WAITING_SECTION_LABEL = "Waiting for approval";

/** A group waiting for approval whose time has passed: it goes out only once approved, not "soon". */
export function overdueWaiting(status: string, scheduledFor: string, nowMs: number): boolean {
  const at = Date.parse(scheduledFor);
  return status === "pending_approval" && Number.isFinite(at) && at < nowMs;
}
