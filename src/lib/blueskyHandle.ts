/**
 * What people type or paste as their Bluesky handle, as the plain handle (or email) that
 * Bluesky's login accepts: "@name.bsky.social" and "https://bsky.app/profile/name.bsky.social"
 * both become "name.bsky.social". Bluesky reads anything containing "@" as an email address.
 *
 * Import-free so it can be unit-tested standalone (scripts/test-bluesky-connect.mjs).
 */
export function cleanBlueskyHandle(input: unknown): string {
  if (typeof input !== "string") return "";
  return input
    // Invisible characters that come along when a handle is copied from the Bluesky app
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "")
    .trim()
    .replace(/^(?:https?:\/\/)?(?:www\.)?bsky\.app\/profile\//i, "")
    .replace(/[/?#].*$/, "")
    .replace(/^@+/, "")
    .trim();
}
