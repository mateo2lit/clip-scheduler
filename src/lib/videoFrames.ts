/**
 * Samples a few stills from a video in the browser, for the AI caption and hashtag tools, so the
 * video file itself never has to be sent. Browser only.
 */
import type { VideoStill } from "@/lib/aiCaptionPrompt";

const MAX_STILLS = 8;
const MAX_SIDE = 768;
/** Per still; tried at falling quality until it fits. Sizes are base64 characters. */
const TARGET_CHARS = 150_000;
const QUALITIES = [0.7, 0.55, 0.4];
/** All stills together. The routes accept 3 MB with the text (MAX_AI_STILLS_BODY_BYTES). */
const MAX_TOTAL_CHARS = 2_500_000;
const TOTAL_TIMEOUT_MS = 20_000;
const SEEK_TIMEOUT_MS = 5_000;

/** Up to `max` evenly spread times between 4% and 96% of the video; fewer for very short ones. */
export function stillTimes(duration: number, max: number = MAX_STILLS): number[] {
  if (!Number.isFinite(duration) || duration <= 0) return [0];
  const count = Math.max(1, Math.min(max, Math.ceil(duration * 2)));
  if (count === 1) return [duration / 2];
  return Array.from({ length: count }, (_, i) => duration * (0.04 + (0.92 * i) / (count - 1)));
}

/** Drops every other still until the rest fit, so what is left still spans the video. */
export function fitTotal(stills: VideoStill[], maxChars: number = MAX_TOTAL_CHARS): VideoStill[] {
  let kept = stills;
  while (kept.length > 0 && kept.reduce((sum, s) => sum + s.data.length, 0) > maxChars) {
    kept = kept.length === 1 ? [] : kept.filter((_, i) => i % 2 === 0);
  }
  return kept;
}

/** Resolves true when `event` fires, false on an error or after `ms`. Runs `start` once listening. */
function waitFor(video: HTMLVideoElement, event: string, ms: number, start: () => void): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(timer);
      video.removeEventListener(event, onEvent);
      video.removeEventListener("error", onError);
      resolve(ok);
    };
    const onEvent = () => done(true);
    const onError = () => done(false);
    const timer = setTimeout(() => done(false), Math.max(0, ms));
    video.addEventListener(event, onEvent);
    video.addEventListener("error", onError);
    try {
      start();
    } catch {
      done(false);
    }
  });
}

/** The current picture as base64 JPEG without the data: prefix. Throws if the canvas can't be read. */
function capture(video: HTMLVideoElement, canvas: HTMLCanvasElement): string {
  const scale = Math.min(MAX_SIDE / Math.max(video.videoWidth, video.videoHeight), 1);
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No canvas");
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  let data = "";
  for (const quality of QUALITIES) {
    data = canvas.toDataURL("image/jpeg", quality).split(",")[1] ?? "";
    if (data.length <= TARGET_CHARS) break;
  }
  return data;
}

/**
 * Stills from a chosen file or a video URL, in order. Never throws and never takes much longer than
 * 20 seconds: returns whatever was captured by then, which can be nothing (a format the browser
 * can't play, a link that no longer works).
 */
export async function sampleVideoStills(source: Blob | string): Promise<VideoStill[]> {
  const stills: VideoStill[] = [];
  const deadline = Date.now() + TOTAL_TIMEOUT_MS;
  const left = () => deadline - Date.now();
  let video: HTMLVideoElement | null = null;
  let objectUrl: string | null = null;
  try {
    const el = (video = document.createElement("video"));
    el.muted = true;
    el.playsInline = true;
    el.preload = "auto";
    if (typeof source === "string") {
      // Without this the canvas can't be read back.
      el.crossOrigin = "anonymous";
    } else {
      objectUrl = URL.createObjectURL(source);
    }
    const src = objectUrl ?? (source as string);
    if (!(await waitFor(el, "loadedmetadata", left(), () => { el.src = src; el.load(); }))) return stills;
    if (!el.videoWidth || !el.videoHeight) return stills;

    const seek = (time: number) => waitFor(el, "seeked", Math.min(SEEK_TIMEOUT_MS, left()), () => { el.currentTime = time; });

    let duration = el.duration;
    if (!Number.isFinite(duration)) {
      // Browser recordings don't state their length until the end has been reached.
      await seek(1e7);
      duration = Number.isFinite(el.duration) ? el.duration : el.currentTime;
    }

    const canvas = document.createElement("canvas");
    for (const time of stillTimes(duration)) {
      if (left() <= 0) break;
      if (!(await seek(time)) || el.readyState < 2) continue;
      const data = capture(el, canvas);
      if (data) stills.push({ data, time: Math.round(time * 10) / 10 });
    }
  } catch {
    // Keep what was captured before the failure.
  } finally {
    if (video) {
      video.removeAttribute("src");
      try { video.load(); } catch {}
    }
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
  return fitTotal(stills);
}
