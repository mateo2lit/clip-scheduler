/**
 * One status for a post that goes to several platforms (one scheduled_posts row each).
 * The worst case wins, so a failure is never hidden behind a platform that went through.
 * Import-free so it can be unit-tested standalone (scripts/test-post-group-status.mjs).
 */
export type GroupStatus = "failed" | "partial_failure" | "posting" | "scheduled" | "posted";

export function computeGroupStatus(posts: { status: string }[]): GroupStatus {
  const has = (...wanted: string[]) => posts.some((p) => wanted.includes(p.status));
  if (posts.length > 0 && posts.every((p) => p.status === "failed")) return "failed";
  if (has("failed")) return "partial_failure";
  if (has("posting", "ig_processing")) return "posting";
  if (posts.length > 0 && posts.every((p) => p.status === "posted")) return "posted";
  return "scheduled";
}

/** When the group shows: the time of a row still waiting to post, otherwise its first row's time. */
export function groupScheduledFor(posts: { status: string; scheduled_for: string }[]): string {
  return (posts.find((p) => p.status === "scheduled") ?? posts[0]).scheduled_for;
}
