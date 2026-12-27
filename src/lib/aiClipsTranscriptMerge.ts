// src/lib/aiClipsTranscriptMerge.ts
// Pure transcript merge / dedup logic. Used by ai-clips-merge.yml workflow.

export type WordSegment = {
  start: number;   // seconds (within parent chunk's local time)
  end: number;
  word: string;
};

export type ChunkTranscript = {
  chunk_index: number;
  start_sec: number;        // chunk's start in source-video time
  end_sec: number;
  transcript: string;
  word_segments_json: WordSegment[];
};

export type MergedTranscript = {
  transcript: string;
  word_segments_json: WordSegment[];  // timestamps shifted to source-video time
};

type Span = { start: number; end: number };

/** The seconds covered by the chunks, as spans in order that don't touch each other. */
function spansOf(chunks: Pick<ChunkTranscript, "start_sec" | "end_sec">[]): Span[] {
  const spans: Span[] = [];
  const sorted = chunks
    .map((c) => ({ start: Number(c.start_sec), end: Number(c.end_sec) }))
    .sort((a, b) => a.start - b.start);
  for (const { start, end } of sorted) {
    const last = spans[spans.length - 1];
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else spans.push({ start, end });
  }
  return spans;
}

/**
 * How much of the audio in `all` the `done` chunks cover (0 to 1), and the parts they leave out.
 * Counted in seconds, because chunks overlap and the last one is shorter.
 */
export function chunkCoverage(
  all: Pick<ChunkTranscript, "start_sec" | "end_sec">[],
  done: Pick<ChunkTranscript, "start_sec" | "end_sec">[]
): { share: number; gaps: Span[] } {
  const covered = spansOf(done);
  const gaps: Span[] = [];
  let total = 0;
  for (const span of spansOf(all)) {
    total += span.end - span.start;
    let from = span.start;
    for (const c of covered) {
      if (c.end <= from || c.start >= span.end) continue;
      if (c.start > from) gaps.push({ start: from, end: c.start });
      from = Math.max(from, c.end);
    }
    if (from < span.end) gaps.push({ start: from, end: span.end });
  }
  const missing = gaps.reduce((sum, g) => sum + g.end - g.start, 0);
  return { share: total > 0 ? 1 - missing / total : Number(done.length === all.length), gaps };
}

/**
 * Merge sequential chunk transcripts into one. Dedupes 5-second overlap windows by
 * word timestamps with a 250 ms tolerance.
 *
 * Assumptions:
 *  - Chunks are passed in sorted by chunk_index already.
 *  - Word timestamps within a chunk are LOCAL to that chunk (start at 0).
 */
export function mergeChunkTranscripts(
  chunks: ChunkTranscript[],
  overlapToleranceSec = 0.25
): MergedTranscript {
  const sorted = [...chunks].sort((a, b) => a.chunk_index - b.chunk_index);
  const merged: WordSegment[] = [];
  let lastEmittedEndSec = -Infinity;

  for (const chunk of sorted) {
    const offset = chunk.start_sec;
    for (const w of (chunk.word_segments_json ?? [])) {
      const absStart = w.start + offset;
      const absEnd = w.end + offset;
      // Skip if a word covering ~the same start time was already emitted
      if (absStart <= lastEmittedEndSec - overlapToleranceSec) continue;
      merged.push({ start: absStart, end: absEnd, word: w.word });
      if (absEnd > lastEmittedEndSec) lastEmittedEndSec = absEnd;
    }
  }

  // Reassemble human-readable transcript from words
  const text = merged.map((w) => w.word).join(" ").replace(/\s+([.,!?;:])/g, "$1").trim();
  return { transcript: text, word_segments_json: merged };
}
