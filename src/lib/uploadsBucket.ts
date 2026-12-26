/**
 * The Supabase Storage bucket that holds uploads, resolved the same way as the composer.
 *
 * Import-free so it can be unit-tested standalone (scripts/test-ownership.mjs).
 */

/**
 * Read at call time. The literal `process.env.NEXT_PUBLIC_...` accesses let Next.js inline
 * them in client bundles. Deliberately ignores the worker's `UPLOADS_BUCKET`.
 */
export function getUploadsBucket(): string {
  return process.env.NEXT_PUBLIC_UPLOADS_BUCKET || process.env.NEXT_PUBLIC_STORAGE_BUCKET || "clips";
}
