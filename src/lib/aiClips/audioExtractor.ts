// src/lib/aiClips/audioExtractor.ts
// MP4/MOV path. FFmpeg.wasm fallback lives in ffmpegFallback.ts.
//
// Reads only the audio frames, by byte range, using the sample table in moov.
// It does not stream the file through mp4box: mp4box frees a buffer only once
// every byte in it was extracted, and with only the audio track extracted the
// video bytes never count, so it kept the whole file (1.4 GB+) in tab memory and
// Chrome failed the read with NotReadableError. AAC frames are sent as ADTS
// (a 7-byte header per frame), which ffmpeg/Whisper read natively, so nothing
// is decoded or re-encoded in the browser.

import { createFile, MP4BoxBuffer, type Movie } from "mp4box";
import type { AudioChunkMeta } from "@/types/aiClipsLarge";
import { aacChunksFromSamples, parseAudioSpecificConfig, type AacSample } from "@/lib/aiClips/aacChunks";
import { MAX_CHUNK_BYTES, type AudioCheckpoint } from "@/lib/aiClips/chunkPlan";
import type { VideoTracks } from "@/lib/aiClips/largeFileSupport";

export type ExtractedChunk = AudioChunkMeta & { blob: Blob };

export type ExtractOptions = {
  signal?: AbortSignal;
  checkpoint?: AudioCheckpoint;
  chunkSeconds?: number;       // default 30
  onProgress?: (sec: number, totalSec: number) => void;
};

const DEFAULT_CHUNK_SECONDS = 30;

/**
 * Async generator: extracts audio from `file` and yields ExtractedChunk objects,
 * each an ADTS AAC blob covering ~chunkSeconds of audio.
 *
 * MP4/MOV with AAC audio is handled here. Any other audio codec is handed to the
 * FFmpeg.wasm fallback.
 */
export async function* extractAudioChunks(
  file: Blob,
  opts: ExtractOptions = {}
): AsyncGenerator<ExtractedChunk> {
  const chunkSeconds = opts.chunkSeconds ?? DEFAULT_CHUNK_SECONDS;

  const mp4 = createFile();
  const info = await primeMp4WithMoov(file, mp4, opts.signal);

  const audioTrack = info.tracks.find((t) => t.type === "audio");
  if (!audioTrack) throw new Error("No audio track in source file.");

  const trak: any = mp4.getTrackById(audioTrack.id);
  const samples: AacSample[] | undefined = trak?.samples;
  const asc = findAudioSpecificConfig(trak);
  const adts = asc ? parseAudioSpecificConfig(asc) : null;

  if (!audioTrack.codec?.startsWith("mp4a.40") || !adts || !samples?.length) {
    const { extractAudioChunksFfmpeg } = await import("@/lib/aiClips/ffmpegFallback");
    yield* extractAudioChunksFfmpeg(file as File, opts);
    return;
  }

  const totalDurationSec = (info.duration / info.timescale) || 0;
  const readRange = async (start: number, end: number) => {
    opts.signal?.throwIfAborted();
    if (start < 0 || end > file.size) throw new Error("The recording is incomplete. Pick the full video.");
    const data = new Uint8Array(await file.slice(start, end).arrayBuffer());
    opts.signal?.throwIfAborted();
    return data;
  };

  const { count = 0, endSec = 0 } = opts.checkpoint ?? {};
  // The last saved ADTS chunk ends on an AAC frame boundary. Skip its
  // samples before scheduling disk reads, even on multi-hour recordings.
  let first = 0;
  if (count) {
    first = samples.findIndex(s => s.dts / s.timescale >= endSec - 0.000001);
    const last = samples[samples.length - 1];
    const boundary = first < 0 ? (last.dts + last.duration) / last.timescale : samples[first].dts / samples[first].timescale;
    if (Math.abs(boundary - endSec) > 0.000001) throw new Error("The audio doesn't match this project. Pick the original recording.");
    if (first < 0) return;
  }
  const remaining = first ? samples.slice(first) : samples;
  for await (const chunk of aacChunksFromSamples(remaining, adts, readRange, chunkSeconds, MAX_CHUNK_BYTES)) {
    opts.onProgress?.(chunk.endSec, totalDurationSec);
    yield { index: count + chunk.index, startSec: chunk.startSec, endSec: chunk.endSec, blob: new Blob(chunk.parts, { type: "audio/aac" }) };
  }
}

/** The DecoderSpecificInfo (tag 5) inside the sample entry's esds is the AudioSpecificConfig. */
export function findAudioSpecificConfig(trak: any): Uint8Array | null {
  const entry = trak?.mdia?.minf?.stbl?.stsd?.entries?.[0];
  const find = (d: any): Uint8Array | null => {
    if (!d) return null;
    if (d.tag === 5 && d.data?.length) return new Uint8Array(d.data);
    for (const c of d.descs ?? []) {
      const r = find(c);
      if (r) return r;
    }
    return null;
  };
  return find(entry?.esds?.esd);
}

const INVALID_INDEX = "Couldn't read the video index. Pick a complete MP4 or MOV recording.";

/**
 * Find the index by following the top-level box headers. Both front and rear
 * indexes can be tens of MB on long recordings. Fixed head/tail windows miss
 * these, and reading the intervening video would exhaust browser memory.
 * Offset tables in non-fragmented MP4s point into the original file, so only
 * ftyp and moov need to be passed to the parser.
 */
async function readIndex(file: Blob, signal?: AbortSignal): Promise<ArrayBuffer> {
  let offset = 0;
  let brand: Blob | undefined;
  while (offset + 8 <= file.size) {
    signal?.throwIfAborted();
    const head = new DataView(await file.slice(offset, offset + 16).arrayBuffer());
    if (head.byteLength < 8) break;
    const kind = head.getUint32(4);
    const shortSize = head.getUint32(0);
    if (shortSize === 1 && head.byteLength < 16) break;
    const bytes = shortSize === 1 ? Number(head.getBigUint64(8)) : shortSize || file.size - offset;
    if (bytes < (shortSize === 1 ? 16 : 8) || bytes > file.size - offset) break;
    if (kind === 0x66747970 && bytes <= 65536) brand = file.slice(offset, offset + bytes); // ftyp
    if (kind === 0x6d6f6f76) { // moov
      if (bytes > 128 * 1024 * 1024) break;
      const index = file.slice(offset, offset + bytes);
      return (brand ? new Blob([brand, index]) : index).arrayBuffer();
    }
    offset += bytes;
  }
  throw new Error(INVALID_INDEX);
}

export async function primeMp4WithMoov(
  file: Blob,
  mp4: ReturnType<typeof createFile>,
  signal?: AbortSignal,
): Promise<Movie> {
  const controller = new AbortController();
  const cancel = () => controller.abort(signal?.reason);
  signal?.throwIfAborted();
  signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => controller.abort(new Error(INVALID_INDEX)), 15_000);
  try {
    const index = await Promise.race([
      readIndex(file, controller.signal),
      new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(controller.signal.reason))),
    ]);
    signal?.throwIfAborted();
    // appendBuffer fires onReady synchronously for a complete moov.
    let ready: Movie | undefined;
    mp4.onReady = (info) => { ready = info; };
    mp4.onError = () => { throw new Error(INVALID_INDEX); };
    mp4.appendBuffer(MP4BoxBuffer.fromArrayBuffer(index, 0));
    if (!ready) throw new Error(INVALID_INDEX);
    return ready;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

export async function probeMp4(file: File): Promise<{ durationSec: number; hasAudio: boolean; tracks: VideoTracks }> {
  const info = await primeMp4WithMoov(file, createFile());
  return {
    durationSec: info.duration / info.timescale,
    hasAudio: info.tracks.some((t) => t.type === "audio"),
    tracks: {
      videoCodec: info.tracks.find((t) => t.type === "video")?.codec ?? null,
      audioCodec: info.tracks.find((t) => t.type === "audio")?.codec ?? null,
      isFragmented: !!info.isFragmented,
    },
  };
}
