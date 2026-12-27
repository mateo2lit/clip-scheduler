// The video shape a clip is burned into, for the preview on its card: which part of the card is the
// finished frame, how the clip sits in it, and where captions can be dragged.
import type { ConvertMode, SubtitleStyle } from "@/app/ai-clips/types";

type Size = { width: number; height: number };

/** Same as TARGETS in .github/workflows/ai-clip-burn.yml. "landscape" keeps the clip's own size. */
export const OUTPUT_SIZES: Record<Exclude<ConvertMode, "landscape">, Size> = {
  portrait_blur: { width: 1080, height: 1920 },
  portrait_auto: { width: 1080, height: 1920 },
  portrait_crop: { width: 1080, height: 1920 },
  portrait_45: { width: 1080, height: 1350 },
  square: { width: 1080, height: 1080 },
};

export type PreviewFrame = {
  /** Size of the finished frame in preview pixels, as large as fits the card. It sits in the middle. */
  width: number;
  height: number;
  /** "cover" fills the frame and cuts off the rest, "contain" shows the whole clip. */
  fit: "cover" | "contain";
  /** Bars above and below the clip that the burn fills with a blurred copy. */
  blurredBars: boolean;
};

/** `clip` is the real video's size, null until the browser knows it. */
export function previewFrame(mode: ConvertMode, clip: Size | null, card: Size): PreviewFrame {
  const known = !!clip && clip.width > 0 && clip.height > 0;
  const output = mode === "landscape" ? (known ? clip : card) : OUTPUT_SIZES[mode];
  const scale = Math.min(card.width / output.width, card.height / output.height);
  // The burn makes the clip as wide as the frame. Rounding to even pixels must not count as a bar.
  const blurredBars = mode === "portrait_blur" && known && clip.width / clip.height > (output.width / output.height) * 1.01;
  return { width: output.width * scale, height: output.height * scale, fit: blurredBars ? "contain" : "cover", blurredBars };
}

/**
 * The part of the clip behind the blur: scaled until it covers the frame, then cut to it from the middle.
 * In pixels of the clip.
 */
export function coverCrop(clip: Size, frame: Size): Size & { x: number; y: number } {
  const scale = Math.min(clip.width / frame.width, clip.height / frame.height);
  const width = frame.width * scale;
  const height = frame.height * scale;
  return { x: (clip.width - width) / 2, y: (clip.height - height) / 2, width, height };
}

/**
 * The burn's boxblur=20:4 as a CSS blur, as a share of the frame's width. It works out at 0.022 for
 * brightness and 0.044 for color, which the burn stores at half size. With the preview's zoom this is in between.
 */
export const BLUR_SHARE = 0.028;

/** Whether the finished clip differs from the stored one, so it has to be rendered first. */
export const needsBurn = (style: SubtitleStyle, hasWords: boolean, mode: ConvertMode): boolean =>
  !!style.edit || !!style.split || mode !== "landscape" || (style.titleEnabled ?? true) || (style.animation !== "none" && hasWords);

// ── Dragging ─────────────────────────────────────────────────────────────────

/** Middle of the captions or title as a share of the frame's height, kept on the frame. */
export const clampSpot = (y: number): number => Math.max(0.01, Math.min(0.98, y));

const KEY_STEPS: Record<string, number> = { ArrowUp: -0.01, ArrowDown: 0.01, PageUp: -0.1, PageDown: 0.1 };

/** Where a key moves it to, or null for a key that doesn't move it. */
export const spotForKey = (key: string, y: number): number | null =>
  Object.hasOwn(KEY_STEPS, key) ? clampSpot(y + KEY_STEPS[key]) : null;
