/**
 * How a large file's audio is cut into chunks for upload and transcription.
 *
 * Deliberately import-free so it can be unit-tested standalone
 * (scripts/test-chunk-plan.mjs).
 */

/** Short videos keep small chunks, so the upload shows progress and starts quickly. */
export const MIN_CHUNK_SECONDS = 30;
/** Longest chunk. 100 s of 320 kbps audio is 4 MB, still under the upload limit below. */
export const MAX_CHUNK_SECONDS = 100;
/** Chunks grow with the video to stay around this many. */
const TARGET_CHUNKS = 120;
/** Vercel refuses request bodies over 4.5 MB, and each chunk is one request. */
export const MAX_CHUNK_BYTES = 4_200_000;

export function chunkSecondsFor(durationSec: number): number {
  const wanted = Math.ceil((Number.isFinite(durationSec) ? durationSec : 0) / TARGET_CHUNKS);
  return Math.min(MAX_CHUNK_SECONDS, Math.max(MIN_CHUNK_SECONDS, wanted));
}
