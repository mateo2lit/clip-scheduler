/**
 * Shared team/user ownership checks for rows and storage paths.
 *
 * Import-free so it can be unit-tested standalone (scripts/test-ownership.mjs).
 */

export type OwnedRow = { team_id?: string | null; user_id?: string | null };

/**
 * True when `row` belongs to the same owner as `owner`. When both carry a team, the teams
 * must match; otherwise (legacy rows without a team) the user ids must match and be non-empty.
 */
export function sameOwner(owner: OwnedRow, row: OwnedRow): boolean {
  if (owner.team_id && row.team_id) return owner.team_id === row.team_id;
  return !!owner.user_id && owner.user_id === row.user_id;
}

export const FOREIGN_PATH_MESSAGE = "That file isn't in your team's storage.";

/**
 * Why the worker refused to publish through an account of another team. Deliberately avoids
 * "reconnect", "expired" and "not connected", which make the worker send a reconnect email.
 */
export const ACCOUNT_NOT_IN_TEAM_MESSAGE = "This post's account belongs to a different team, so it wasn't published. Schedule it again with one of your team's accounts.";

const MAX_PATH_LENGTH = 1024;
const FORBIDDEN_CHARS = /[\\\x00-\x1f\x7f]/;

/**
 * True when `path` is a plain storage path inside the caller's team folder (`<teamId>/...`)
 * or their own user folder (`<userId>/...`): no traversal (including `%2e` written for a dot, and encoded slashes),
 * empty segments, backslashes or control characters, and at most 1024 characters.
 */
export function isOwnStoragePath(path: unknown, ctx: { teamId: string; userId: string }): path is string {
  if (typeof path !== "string" || path.length > MAX_PATH_LENGTH) return false;
  if (FORBIDDEN_CHARS.test(path)) return false;
  const inOwnFolder = [ctx.teamId, ctx.userId].some(
    (id) => !!id && path.startsWith(`${id}/`) && path.length > id.length + 1
  );
  if (!inOwnFolder) return false;
  return path.split("/").every((segment) => {
    // Storage URLs are not encoded, so `%2e` reaches the server as a dot.
    const plain = segment.replace(/%2e/gi, ".");
    return plain !== "" && plain !== "." && plain !== ".." && !/%(2f|5c)/i.test(segment);
  });
}
