// src/lib/services/videoProbe.ts
// Checks on an uploaded video that read only a few bytes of it:
// - sniffContainer: is the first chunk an MP4/MOV/M4V or a WebM/MKV container?
// - probeMp4: best-effort duration and frame size from the moov atom, read
//   through two byte ranges (head and tail) so the whole file is never buffered
//   (a worker that buffered a 192 MB video was killed for memory).
// A probe failure is not an error: the fields stay null.

import { createFile, MP4BoxBuffer, type Movie } from "mp4box";

export type VideoContainer = "mp4" | "webm";

export type ProbeResult = {
  duration_seconds: number | null;
  width: number | null;
  height: number | null;
};

/** Reads bytes `start..end` of the file, both inclusive (an HTTP Range request). */
export type FetchRange = (start: number, end: number) => Promise<Uint8Array>;

export type ProbeOptions = { headBytes?: number; tailBytes?: number; timeoutMs?: number };

const DEFAULT_HEAD_BYTES = 2 * 1024 * 1024;
const DEFAULT_TAIL_BYTES = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;

export function sniffContainer(head: Uint8Array): VideoContainer | null {
  if (head.length >= 8 && head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70) return "mp4"; // "ftyp"
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return "webm"; // EBML
  return null;
}

const UNKNOWN: ProbeResult = { duration_seconds: null, width: null, height: null };

function positive(n: unknown): number | null {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
}

function fromMovie(info: Movie): ProbeResult {
  const timescale = positive(info.timescale);
  const duration = positive(info.duration);
  const video = info.videoTracks?.[0]?.video;
  return {
    duration_seconds: timescale !== null && duration !== null ? duration / timescale : null,
    width: positive(video?.width),
    height: positive(video?.height),
  };
}

export async function probeMp4(size: number, fetchRange: FetchRange, opts: ProbeOptions = {}): Promise<ProbeResult> {
  const headBytes = opts.headBytes ?? DEFAULT_HEAD_BYTES;
  const tailBytes = opts.tailBytes ?? DEFAULT_TAIL_BYTES;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isSafeInteger(size) || size <= 0) return { ...UNKNOWN };

  // Half-open [start, end) ranges: the head, then the tail when the file is larger.
  const ranges: { start: number; end: number }[] = [{ start: 0, end: Math.min(size, headBytes) }];
  if (size > headBytes) ranges.push({ start: Math.max(headBytes, size - tailBytes), end: size });

  return new Promise<ProbeResult>((resolve) => {
    let settled = false;
    const finish = (result: ProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ...UNKNOWN }), timeoutMs);

    void (async () => {
      try {
        const mp4 = createFile();
        mp4.onError = () => finish({ ...UNKNOWN });
        mp4.onReady = (info: Movie) => finish(fromMovie(info));
        for (const { start, end } of ranges) {
          if (settled) return;
          const chunk = await fetchRange(start, end - 1);
          if (settled) return;
          const ab = chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength) as ArrayBuffer;
          mp4.appendBuffer(MP4BoxBuffer.fromArrayBuffer(ab, start));
        }
        if (!settled) mp4.flush();
        // Both ranges read and no moov found: nothing more will arrive.
        finish({ ...UNKNOWN });
      } catch {
        finish({ ...UNKNOWN });
      }
    })();
  });
}
