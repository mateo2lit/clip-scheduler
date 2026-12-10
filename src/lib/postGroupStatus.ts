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
