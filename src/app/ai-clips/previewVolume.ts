// How loud clips play while you review them. Remembered in this browser; never changes the clip itself.
// Import-free so tests can load it directly.

export type PreviewVolume = { level: number; muted: boolean };

// Clips keep the source's loudness, which is often mixed hot, so the first play starts quiet.
export const DEFAULT_PREVIEW_VOLUME: PreviewVolume = { level: 40, muted: false };

const KEY = "clipdash.aiClips.previewVolume";

/** Slider position (0-100) to the player's 0-1 volume. Squared, because hearing isn't linear. */
export function playerVolume({ level, muted }: PreviewVolume): number {
  return muted ? 0 : (Math.max(0, Math.min(100, level)) / 100) ** 2;
}

export function savePreviewVolume(volume: PreviewVolume, store?: Pick<Storage, "setItem">): void {
  try { (store ?? window.localStorage).setItem(KEY, JSON.stringify(volume)); } catch { /* storage blocked: not worth an error */ }
}

export function loadPreviewVolume(store?: Pick<Storage, "getItem">): PreviewVolume {
  try {
    const saved = JSON.parse((store ?? window.localStorage).getItem(KEY) || "null");
    if (typeof saved?.level !== "number" || !Number.isFinite(saved.level)) return DEFAULT_PREVIEW_VOLUME;
    return { level: Math.max(0, Math.min(100, saved.level)), muted: saved.muted === true };
  } catch {
    return DEFAULT_PREVIEW_VOLUME;
  }
}
