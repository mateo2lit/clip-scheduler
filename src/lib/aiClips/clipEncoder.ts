// src/lib/aiClips/clipEncoder.ts
// Cuts a clip out of a large local MP4 for the large-file AI Clips path.
//
// It remuxes instead of re-encoding: the sample tables in moov say where every
// video and audio frame is, so only the clip's bytes are read from the file and
// handed straight to mp4-muxer. The old version streamed the whole file through
// mp4box (which kept all of it in memory, the same NotReadableError bug as the
// audio extractor), decoded every frame into memory, and dropped the audio.
//
// The clip starts on the keyframe at or before startSec, because a remux can
// only cut on keyframes; for typical exports that is at most a couple of seconds early.

import { createFile, DataStream, Endianness } from "mp4box";
import type { TransformationMatrix } from "mp4-muxer";
import { findAudioSpecificConfig, primeMp4WithMoov } from "@/lib/aiClips/audioExtractor";
import { planReads, type AacSample } from "@/lib/aiClips/aacChunks";

export type EncodeClipOptions = {
  startSec: number;
  endSec: number;
  onProgress?: (done: number, total: number | undefined) => void;
};

type TrakSample = AacSample & { cts: number; is_sync: boolean };

/** Leading media trimmed by a track's edit list, including any initial empty edit. */
function trackOrigin(track: any, movieTimescale: number, timescale: number): number {
  let delay = 0;
  for (const edit of track?.edts?.elst?.entries ?? []) {
    if (edit.media_time >= 0) return edit.media_time / timescale - delay;
    delay += edit.segment_duration / movieTimescale;
  }
  return 0;
}

/** The turn a phone stores for an upright recording. A copied clip needs it too, or it plays sideways. */
function displayMatrix(track: any): TransformationMatrix | undefined {
  const matrix = track?.tkhd?.matrix;
  if (matrix?.length !== 9) return undefined;
  // Stored as whole numbers: 2.30 fixed point in the last column, 16.16 in the others.
  return Array.from(matrix as number[], (v, i) => (v | 0) / (i % 3 === 2 ? 2 ** 30 : 2 ** 16)) as TransformationMatrix;
}

/** Build the potentially large sample tables just once for a whole batch. */
export async function openClipSource(file: Blob, signal?: AbortSignal) {
  const mp4 = createFile();
  const info = await primeMp4WithMoov(file, mp4, signal);

  const videoTrack = info.tracks.find((t) => t.type === "video");
  if (!videoTrack) throw new Error("No video track in source.");
  const vTrak: any = mp4.getTrackById(videoTrack.id);
  const vEntry = vTrak?.mdia?.minf?.stbl?.stsd?.entries?.[0];
  if (!vEntry?.avcC) throw new Error("This video isn't H.264, which large-file clips need. Re-export it as H.264 MP4.");
  const vSamples: TrakSample[] = vTrak.samples ?? [];

  const audioTrack = info.tracks.find((t) => t.type === "audio");
  const aTrak: any = audioTrack ? mp4.getTrackById(audioTrack.id) : null;
  const asc = findAudioSpecificConfig(aTrak);
  const aSamples: TrakSample[] = aTrak?.samples ?? [];
  if (!audioTrack?.codec?.startsWith("mp4a.40") || !asc || !aSamples.length) {
    throw new Error("Couldn't read AAC audio. Pick the original MP4 or MOV recording.");
  }
  // Transcription sees raw AAC timestamps. Map video composition times to
  // that clock, accounting for H.264 reordering and AAC encoder priming.
  const videoOffset = trackOrigin(aTrak, info.timescale, audioTrack.timescale)
    - trackOrigin(vTrak, info.timescale, videoTrack.timescale);
  const index = { rotation: displayMatrix(vTrak), videoTrack, vEntry, vSamples, audioTrack, asc, aSamples, videoOffset };
  return { durationSec: info.duration / info.timescale, encode: (opts: EncodeClipOptions) => cutClip(file, index, opts, signal) };
}

type ClipIndex = {
  rotation?: TransformationMatrix;
  videoOffset: number;
  videoTrack: import("mp4box").Track;
  vEntry: any;
  vSamples: TrakSample[];
  audioTrack: import("mp4box").Track;
  asc: Uint8Array;
  aSamples: TrakSample[];
};

/** startSec is the first keyframe, for subtitle timing. */
/** A single unusable segment should not prevent other moments from being saved. */
export class MomentCutError extends Error {}

async function cutClip(file: Blob, { rotation, videoTrack, vEntry, vSamples, audioTrack, asc, aSamples, videoOffset }: ClipIndex,
  opts: EncodeClipOptions, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const cut = selectClipSamples(vSamples, aSamples, opts.startSec, opts.endSec, videoOffset);
  if (!cut.video.length) throw new MomentCutError("This moment is outside the video.");
  if (!cut.audio.length) throw new MomentCutError("No audio at this moment. Pick the original recording.");

  const { Muxer, ArrayBufferTarget } = await import("mp4-muxer");
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: "avc", width: videoTrack.video?.width ?? 1920, height: videoTrack.video?.height ?? 1080, rotation },
    audio: { codec: "aac", numberOfChannels: audioTrack.audio?.channel_count ?? 2, sampleRate: audioTrack.audio?.sample_rate ?? 48000 },
    // Reserve moov space up front: same fast-start file as "in-memory" without holding
    // every chunk a second time until finalize.
    fastStart: { expectedVideoChunks: cut.video.length, expectedAudioChunks: cut.audio.length },
    firstTimestampBehavior: "offset",
  });

  const vMeta = {
    decoderConfig: {
      codec: videoTrack.codec,
      codedWidth: videoTrack.video?.width,
      codedHeight: videoTrack.video?.height,
      description: avcConfigRecord(vEntry.avcC),
    },
  } as EncodedVideoChunkMetadata;
  const aMeta = { decoderConfig: { codec: audioTrack.codec, sampleRate: audioTrack.audio?.sample_rate,
    numberOfChannels: audioTrack.audio?.channel_count, description: asc } } as EncodedAudioChunkMetadata;

  const us = (t: number, ts: number) => Math.round((t / ts) * 1_000_000);
  const total = cut.video.length + cut.audio.length;
  let done = 0;

  // Video and audio are muxed into separate tracks, so each can be added in its own order.
  const key = cut.video[0];
  let signedOffsets = false;
  await readSamples(file, cut.video, (s, data, first) => {
    const pts = us(s.cts - key.cts, s.timescale);
    const dts = us(s.dts - key.dts, s.timescale);
    if (pts < dts) signedOffsets = true;
    muxer.addVideoChunkRaw(data, s.is_sync ? "key" : "delta", pts, us(s.duration, s.timescale),
      first ? vMeta : undefined, pts - dts);
    opts.onProgress?.(++done, total);
  }, signal);
  await readSamples(file, cut.audio, (s, data, first) => {
    muxer.addAudioChunkRaw(data, "key", us(s.dts, s.timescale), us(s.duration, s.timescale), first ? aMeta : undefined);
    opts.onProgress?.(++done, total);
  }, signal);

  signal?.throwIfAborted();
  muxer.finalize();
  if (signedOffsets) markSignedOffsets(muxer.target.buffer);
  const startSec = cut.audio[0].dts / cut.audio[0].timescale;
  const lastAudio = cut.audio[cut.audio.length - 1];
  const videoDuration = cut.video.reduce((end,s)=>Math.max(end,(s.cts-key.cts+s.duration)/s.timescale),0);
  const endSec = Math.min(startSec + videoDuration, (lastAudio.dts + lastAudio.duration) / lastAudio.timescale);
  return { blob: new Blob([muxer.target.buffer], { type: "video/mp4" }), startSec, endSec };
}

/**
 * mp4-muxer always writes a version-0 composition-offset box. Once a clip's
 * first displayed frame is at zero, B-frames can have negative offsets. The
 * bytes are already two's complement. Mark only the video table as version 1
 * so players read them as signed. Walk muxer-generated headers, never payloads.
 */
function markSignedOffsets(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  let start = 0, end = buffer.byteLength;
  // The muxer writes the video track first.
  for (const type of ["moov", "trak", "mdia", "minf", "stbl", "ctts"]) {
    let found = false;
    while (start + 8 <= end) {
      const size = view.getUint32(start);
      if (size < 8 || start + size > end) break;
      if (String.fromCharCode(...new Uint8Array(buffer, start + 4, 4)) === type) {
        found = true;
        end = start + size;
        start += 8;
        break;
      }
      start += size;
    }
    if (!found || start >= end) throw new MomentCutError("Couldn't align the video frames.");
  }
  view.setUint8(start, 1);
}

/**
 * Picks the decode-order run of video samples from the keyframe at or before
 * startSec up to endSec, and the audio samples over the same span. A
 * decode-order prefix starting on a keyframe is always decodable.
 */
export function selectClipSamples<T extends TrakSample>(video: T[], audio: T[], startSec: number, endSec: number, videoOffset = 0) {
  // Decode timestamps are sorted. Seek into the table instead of scanning
  // hours of preceding samples for every short clip.
  function lowerBound(samples: T[], sec: number) {
    let lo = 0, hi = samples.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const s = samples[mid];
      if (s.dts / s.timescale < sec) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  let first = Math.min(video.length - 1, lowerBound(video, startSec - videoOffset));
  while (first >= 0) {
    const s = video[first];
    if (s.is_sync && s.cts / s.timescale + videoOffset <= startSec) break;
    first--;
  }
  if (first < 0) first = video.findIndex((s) => s.is_sync);
  const empty = { video: [] as T[], audio: [] as T[] };
  if (first < 0 || endSec <= startSec) return empty;
  const key = video[first];
  const delay = (key.cts - key.dts) / key.timescale;
  const clipVideo = video.slice(first, lowerBound(video, endSec - videoOffset - delay));
  if (!clipVideo.length) return empty;

  const fromSec = key.cts / key.timescale + videoOffset;
  const toSec = clipVideo.reduce((end, s) => Math.max(end, (s.cts + s.duration) / s.timescale), 0) + videoOffset;
  if (toSec <= startSec || fromSec >= endSec) return empty;
  let audioStart = lowerBound(audio, fromSec);
  const prev = audio[audioStart - 1];
  if (prev && (prev.dts + prev.duration / 2) / prev.timescale > fromSec) audioStart--;
  const clipAudio = audio.slice(audioStart, lowerBound(audio, toSec));
  return { video: clipVideo, audio: clipAudio };
}

/** Reads samples by byte range (batched, never the whole file) and hands each one over in order. */
async function readSamples<T extends TrakSample>(
  file: Blob,
  samples: T[],
  onSample: (s: T, data: Uint8Array, first: boolean) => void,
  signal?: AbortSignal,
): Promise<void> {
  for (const read of planReads(samples)) {
    signal?.throwIfAborted();
    if (read.start < 0 || read.end > file.size) throw new Error("The recording is incomplete. Pick the full video.");
    const bytes = new Uint8Array(await file.slice(read.start, read.end).arrayBuffer());
    signal?.throwIfAborted();
    if (bytes.length !== read.end - read.start) throw new Error("Couldn't read the full recording. Pick the video again.");
    for (let i = read.first; i <= read.last; i++) {
      const s = samples[i];
      const at = s.offset - read.start;
      onSample(s, bytes.subarray(at, at + s.size), i === 0);
    }
  }
}

/** The avcC payload WebCodecs/mp4-muxer expect: the box minus its 8-byte header. */
function avcConfigRecord(avcC: any): Uint8Array {
  const stream = new DataStream(undefined, 0, Endianness.BIG_ENDIAN);
  avcC.write(stream);
  return new Uint8Array(stream.buffer, 8);
}

export async function encodeClip(file: Blob, opts: EncodeClipOptions) {
  const source = await openClipSource(file);
  return source.encode(opts);
}
