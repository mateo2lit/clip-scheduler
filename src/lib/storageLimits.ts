import { introductory } from "@/lib/freePosts";

/**
 * Active storage allowed per plan (sum of `uploads.file_size` where `storage_deleted = false`).
 * The single source for every upload, import and conversion check; the Settings and Support
 * pages advertise these same numbers (5 GB on the free posts, 25 GB Creator, 50 GB Team).
 */
const GB = 1024 * 1024 * 1024;

export const STORAGE_LIMIT_BYTES = {
  free: 5 * GB,
  creator: 25 * GB,
  team: 50 * GB,
} as const;

/** The columns of `teams` that decide the limit. Leave one out and a free workspace can read as a paid one. */
export type StorageTeam = { plan?: string | null; plan_status?: string | null; trial_ends_at?: string | null; stripe_subscription_id?: string | null };

/** A workspace whose trial or plan ended isn't a free one: it keeps the limit of its last plan. */
export function storageLimitBytes(team: StorageTeam | null): number {
  if (introductory(team)) return STORAGE_LIMIT_BYTES.free;
  return team?.plan === "team" ? STORAGE_LIMIT_BYTES.team : STORAGE_LIMIT_BYTES.creator;
}
