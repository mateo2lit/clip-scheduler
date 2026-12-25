/**
 * Whether a large file can be clipped in the browser, decided when the file is picked so an
 * unsupported one is refused before a job exists and any minutes are counted.
 *
 * Clips are cut straight out of the file (clipEncoder.ts), which works for H.264 video with AAC
 * audio in an MP4 or MOV. Smaller files are cut on the server, which reads every format.
 *
 * Deliberately import-free so it can be unit-tested standalone
 * (scripts/test-large-file-support.mjs).
 */

export type VideoTracks = {
  /** Codec strings as mp4box reports them ("avc1.640028", "hvc1.1.6.L120", "mp4a.40.2"). */
  videoCodec: string | null;
  audioCodec: string | null;
  isFragmented: boolean;
};

const LIMIT = "Videos over 30 minutes or 1 GB";
const EXPORT_TIP = "Export it as an MP4 with H.264 video and AAC audio (HandBrake is free and does this), then pick that file. No minutes were used.";

/** Returns what to tell the user when the file can't be clipped, or null when it can. */
export function largeFileProblem(container: string, tracks: VideoTracks | null): string | null {
  if (container === "mkv") {
    return `${LIMIT} need to be MP4 files, and this one is an MKV. If you recorded it in OBS, choose File, then Remux Recordings, to turn it into an MP4 without losing quality. Then pick the MP4. No minutes were used.`;
  }
  if (container !== "mp4" && container !== "mov") {
    return `${LIMIT} need to be MP4 files, and this one is ${container === "webm" ? "a WebM" : "a different format"}. ${EXPORT_TIP}`;
  }
  if (!tracks) {
    return `We couldn't read this video file. ${EXPORT_TIP}`;
  }
  if (tracks.isFragmented) {
    return `${LIMIT} need to be standard MP4 files, and this one is a fragmented MP4. If you recorded it in OBS, choose File, then Remux Recordings, and pick the new file. No minutes were used.`;
  }
  if (!/^avc[13]/.test(tracks.videoCodec ?? "")) {
    const found = /^(hvc1|hev1|dvh1|dvhe)/.test(tracks.videoCodec ?? "") ? "HEVC (H.265)" : "a different format";
    return `${LIMIT} need H.264 video, and this one uses ${found}. ${EXPORT_TIP}`;
  }
  // mp4a.40 is AAC; other mp4a types (MP3) and PCM or AC-3 would give clips without sound
  if (tracks.audioCodec && !tracks.audioCodec.startsWith("mp4a.40")) {
    return `${LIMIT} need AAC audio, and this one uses a different kind. ${EXPORT_TIP}`;
  }
  return null;
}
