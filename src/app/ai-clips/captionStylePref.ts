// Remembers the caption look in this browser, so the one picked on the AI Clips page is used on
// the project page and next time.
import type { SubtitleStyle } from "@/app/ai-clips/types";
import { upgradeCaptionStyle } from "@/lib/captionStyle";

const KEY = "clipdash.aiClips.captionStyle";

/** The look only: a title and dragged positions belong to one clip. */
export function saveCaptionStyle(style: SubtitleStyle, store: Pick<Storage, "setItem"> = window.localStorage): void {
  const { titleText: _text, customCaptionY: _captionY, titleCustomY: _titleY, ...look } = style;
  try { store.setItem(KEY, JSON.stringify(look)); } catch { /* storage full or blocked: not worth an error */ }
}

export function loadCaptionStyle(fallback: SubtitleStyle, store?: Pick<Storage, "getItem">): SubtitleStyle {
  try {
    const saved = JSON.parse((store ?? window.localStorage).getItem(KEY) || "null");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? { ...fallback, ...upgradeCaptionStyle(saved) } : fallback;
  } catch {
    return fallback;
  }
}
