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

export type AudioCheckpoint = { count: number; endSec: number };

/** A resume point is only safe after a continuous run of saved audio from zero. */
export function audioCheckpoint(chunks: {chunk_index: number; start_sec: number; end_sec: number}[]): AudioCheckpoint | null {
  const ordered = [...chunks].sort((a, b) => a.chunk_index - b.chunk_index);
  let endSec = 0;
  for (let i = 0; i < ordered.length; i++) {
    const chunk = ordered[i];
    const start = Number(chunk.start_sec);
    const end = Number(chunk.end_sec);
    if (chunk.chunk_index !== i || chunk.start_sec == null || !Number.isFinite(start) || start < 0 ||
        Math.abs(start - endSec) > 0.001 || !Number.isFinite(end) || end <= start) return null;
    endSec = end;
  }
  return { count: ordered.length, endSec };
}
