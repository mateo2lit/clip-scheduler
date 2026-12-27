// How a caption looks and when it shows, for every preview in the app.
// scripts/caption_ass.py holds the same rules for the burned video, and scripts/test-caption-style.mjs
// runs both on the same input and compares them: change one, change the other.
//
// One definition of size: `fontSize` in a version 2 style is the height of a capital letter, in pixels
// on a 1080x1920 frame, whatever the font. `frameScale` fits that to the real frame or preview.
import { PRESETS, type PresetKey, type SubtitleStyle } from "@/app/ai-clips/types";

export type TimedWord = { word: string; start: number; end: number };
type PreparedWord = TimedWord & { stop: boolean };
export type CaptionGroup = { words: PreparedWord[]; start: number; end: number };
/** Text width in em. */
export type Measure = (text: string) => number;

export const STYLE_VERSION = 2;
const FRAME_W = 1080;
const FRAME_H = 1920;
/** 2.5% and 8.3% of the frame height. */
export const MIN_SIZE = 48;
export const MAX_SIZE = 160;
export const MAX_OUTLINE = 20;
/** Words on screen at once. */
export const MAX_WORDS = 6;
/** On each side. Captions stay clear of the buttons down the right of the apps. */
const CAPTION_MARGIN = 0.11;
const TITLE_MARGIN = 0.08;
const EDGE_MARGIN = 0.02;
const LINE_PITCH = 1.75;
const MAX_LINES = 3;
const DEFAULT_Y = 0.7;
const POSITIONS: Partial<Record<SubtitleStyle["position"], number>> = { top: 0.22, middle: 0.5 };
const TITLE_LINES = 4;
/** Edge of the title box: below the apps' top bar, above their buttons. */
const TITLE_TOP = 0.09;
const TITLE_BOTTOM = 0.84;
const TITLE_PAD_X = 0.35;
const TITLE_PAD_Y = 0.15;
const PAUSE = 0.4;
const HOLD = 0.8;
/** [ms, percent] after a caption appears. */
export const POP: [number, number][] = [[0, 82], [90, 107], [170, 100]];

// Capital height, ascent and descent in em (browsers lay lines out by the last two), and the average
// width of a capital letter for when text can't be measured.
const FONTS: Record<SubtitleStyle["fontFamily"], { cap: number; ascent: number; descent: number; average: number; weights: number[] }> = {
  Montserrat: { cap: 0.7, ascent: 0.968, descent: 0.251, average: 0.8, weights: [400, 700, 900] },
  Oswald: { cap: 0.81, ascent: 1.193, descent: 0.289, average: 0.55, weights: [400, 700] },
  Anton: { cap: 0.859, ascent: 1.176, descent: 0.329, average: 0.5, weights: [400] },
  "Bebas Neue": { cap: 0.7, ascent: 0.9, descent: 0.3, average: 0.42, weights: [400] },
  Poppins: { cap: 0.698, ascent: 1.05, descent: 0.35, average: 0.78, weights: [400, 700, 900] },
  Rubik: { cap: 0.7, ascent: 0.935, descent: 0.25, average: 0.72, weights: [400, 700, 900] },
  Arial: { cap: 0.716, ascent: 0.905, descent: 0.212, average: 0.74, weights: [400, 700] },
};
const fontOf = (family: string) => FONTS[family as SubtitleStyle["fontFamily"]] ?? FONTS.Montserrat;

/** The heaviest weight the family really has, up to the chosen one. Asking for more makes a browser fake it. */
export function cssWeight(family: string, weight: SubtitleStyle["fontWeight"]): number {
  const wanted = weight === "Black" ? 900 : weight === "Bold" ? 700 : 400;
  return Math.max(...fontOf(family).weights.filter((w) => w <= wanted));
}

/** The Google Fonts stylesheet for these families. Asking for a weight a family lacks fails the whole request. */
export function googleFontsUrl(families: string[]): string | null {
  const wanted = families.filter((f) => f !== "Arial" && f in FONTS);
  if (!wanted.length) return null;
  const query = wanted.map((f) => `family=${encodeURIComponent(f)}:wght@${fontOf(f).weights.join(";")}`).join("&");
  return `https://fonts.googleapis.com/css2?${query}&display=swap`;
}

// ── Style ────────────────────────────────────────────────────────────────────

// Styles saved before version 2 held a libass size in video pixels, 8 to 120, which burned at a
// quarter to 2.8% of the height. Old size -> new size: the order is kept, the old default becomes the
// new one, and nothing comes out tiny or giant.
const OLD_SIZES: [number, number][] = [[8, 48], [36, 67], [80, 77], [120, 115]];
// [old, new] of the presets there were then
const OLD_PRESET_SIZES: Record<string, [number, number]> = { karaoke: [40, 77], beasty: [44, 84], deep_diver: [36, 68], youshaei: [48, 84], pod_p: [38, 68] };
const OLD_DEFAULT_SIZE = 80;

function upgradeSize(preset: string | undefined, size: number): number {
  if (preset && Object.hasOwn(OLD_PRESET_SIZES, preset) && OLD_PRESET_SIZES[preset][0] === size) return OLD_PRESET_SIZES[preset][1];
  const s = clamp(size, OLD_SIZES[0][0], OLD_SIZES[OLD_SIZES.length - 1][0]);
  const at = OLD_SIZES.findIndex(([old], i) => i > 0 && s <= old);
  const [a, toA] = OLD_SIZES[at - 1];
  const [b, toB] = OLD_SIZES[at];
  return Math.floor(toA + ((s - a) / (b - a)) * (toB - toA) + 0.5);
}

/** A saved style as a version 2 one. Every style that was stored anywhere has to go through this. */
export function upgradeCaptionStyle<T extends Partial<SubtitleStyle>>(style: T): T {
  if ((Number(style.styleVersion) || 0) >= STYLE_VERSION) return style;
  const old = style.fontSize === undefined || !Number.isFinite(Number(style.fontSize)) ? OLD_DEFAULT_SIZE : Number(style.fontSize);
  const upgraded = { ...style, styleVersion: STYLE_VERSION, fontSize: upgradeSize(style.preset, old) };
  // A size no preset or default ever had, and a position other than the default, were picked by hand
  if (style.preset === "custom") {
    if (![OLD_DEFAULT_SIZE, ...Object.values(OLD_PRESET_SIZES).map(([size]) => size)].includes(old)) upgraded.sizeChosen = true;
    if (style.position === "top" || style.position === "middle") upgraded.positionChosen = true;
  }
  return upgraded;
}

/** Settings that any look can have: changing one keeps the look selected. */
const keepsLook = (key: string) => ["fontSize", "words", "position", "customCaptionY"].includes(key) || key.startsWith("title");

/** `style` with one setting changed by hand. */
export function changeStyle<K extends keyof SubtitleStyle>(style: SubtitleStyle, key: K, value: SubtitleStyle[K]): SubtitleStyle {
  const next: SubtitleStyle = { ...style, [key]: value, preset: keepsLook(key) ? style.preset : "custom" };
  if (key === "fontSize") next.sizeChosen = true;
  if (key === "words") next.wordsChosen = true;
  // A dragged spot wins over Top/Middle/Bottom, so picking one of those has to let go of it
  if (key === "position") { next.positionChosen = true; next.customCaptionY = undefined; }
  if (key === "titlePosition") next.titleCustomY = undefined;
  return next;
}

/** `style` with the look of a built-in preset. The title and any size, position or number of words the user picked stay. */
export function applyPreset(style: SubtitleStyle, key: PresetKey): SubtitleStyle {
  if (style.preset === key) return style;
  const preset = PRESETS[key];
  // One Word starts at one word, whatever number was picked for another look
  const wordsChosen = key === "one_word" ? false : style.wordsChosen;
  return {
    ...style,
    ...preset,
    fontSize: style.sizeChosen ? style.fontSize : preset.fontSize,
    position: style.positionChosen ? style.position : preset.position,
    words: wordsChosen ? style.words : preset.words,
    wordsChosen,
  };
}

/** A saved style with today's values of its built-in look. Any other style stays as it was saved. */
export function refreshLook(style: SubtitleStyle): SubtitleStyle {
  if (!Object.hasOwn(PRESETS, style.preset)) return style;
  const look = applyPreset({ ...style, preset: "custom" }, style.preset as PresetKey);
  return style.wordsChosen ? { ...look, words: style.words, wordsChosen: true } : look;
}

/** The style of one clip: the shared look, with the clip's own title when it has one ("" is the AI title). */
export const styleForClip = (shared: SubtitleStyle, ownTitle: string | undefined): SubtitleStyle =>
  ownTitle === undefined ? shared : { ...shared, titleText: ownTitle };

/** A change made on one clip: the look is for every clip, a changed title text only for this one. */
export function changeForClip(shared: SubtitleStyle, ownTitle: string | undefined, next: SubtitleStyle): { shared: SubtitleStyle; ownTitle: string | undefined } {
  const title = next.titleText ?? "";
  const changed = title !== (styleForClip(shared, ownTitle).titleText ?? "");
  return { shared: { ...next, titleText: shared.titleText }, ownTitle: changed ? title : ownTitle };
}

export const captionY = (style: SubtitleStyle): number => style.customCaptionY ?? POSITIONS[style.position] ?? DEFAULT_Y;

/** Which of Top, Middle and Bottom the captions are at, or null once they were dragged. "auto" is the bottom. */
export const pickedPosition = (style: SubtitleStyle): "top" | "middle" | "bottom" | null =>
  style.customCaptionY != null ? null : style.position === "top" || style.position === "middle" ? style.position : "bottom";

export const sizeLabel = (size: number): string => `${((size / FRAME_H) * 100).toFixed(1)}%`;

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

/**
 * Real pixels per pixel of the 1080x1920 frame. Sizes follow the height, so a caption is the same share
 * of a portrait, square or landscape video; a frame narrower than 9:16 follows its width.
 */
export const frameScale = (width: number, height: number): number => Math.min(width / FRAME_W, height / FRAME_H);

/** The most words on screen at once. Styles saved before `words` go by `lines`. */
export function wordsPerCaption(style: SubtitleStyle): number {
  if (typeof style.words === "number" && Number.isFinite(style.words)) return clamp(Math.floor(style.words), 1, MAX_WORDS);
  return style.lines === 1 ? 3 : 6;
}

// ── Words, groups and timing ─────────────────────────────────────────────────

const EDGES = ".,!?;:\"'\u2018\u2019\u201c\u201d`\u2014\u2013\u2026\\- ";
const EDGE_RE = new RegExp(`^[${EDGES}]+|[${EDGES}]+$`, "g");
const SENTENCE_END = /[.!?\u2026]["'\u2019\u201d)\]]*$/;

/** Clean words in time order: no [Music] or (laughter), no punctuation around a word. */
export function prepareWords(raw: unknown): PreparedWord[] {
  const words: PreparedWord[] = [];
  for (const w of Array.isArray(raw) ? raw : []) {
    if (!w || typeof w !== "object") continue;
    const text = String(w.word ?? "").split(/\s+/).filter(Boolean).join(" ");
    const clean = /^(\[.*\]|\(.*\))$/.test(text) ? "" : text.replace(EDGE_RE, "");
    const start = w.start == null ? NaN : Number(w.start);
    const end = w.end == null ? NaN : Number(w.end);
    if (!clean || !Number.isFinite(start) || !Number.isFinite(end)) continue;
    words.push({ word: clean, start: Math.max(0, start), end: Math.max(0, start, end), stop: SENTENCE_END.test(text) });
  }
  return words.sort((a, b) => a.start - b.start);
}

/**
 * What is on screen together. A pause or the end of a sentence always starts a new caption; in between,
 * words are shared out evenly, so none is left alone if it can be helped. A caption stays until the next
 * one, or for HOLD seconds of silence.
 */
export function captionGroups(words: PreparedWord[], perGroup: number, clipEnd = Infinity): CaptionGroup[] {
  const runs: PreparedWord[][] = [];
  for (const w of words) {
    const run = runs[runs.length - 1];
    const last = run?.[run.length - 1];
    if (last && !last.stop && w.start - last.end <= PAUSE) run.push(w);
    else runs.push([w]);
  }
  const groups: PreparedWord[][] = [];
  for (const run of runs) {
    const cost = Array<number>(run.length + 1).fill(0);
    const take = Array<number>(run.length + 1).fill(0);
    for (let i = run.length - 1; i >= 0; i--) {
      cost[i] = Infinity;
      for (let n = Math.min(perGroup, run.length - i); n >= 1; n--) {
        const c = (perGroup - n) ** 2 + cost[i + n];
        if (c < cost[i]) { cost[i] = c; take[i] = n; }
      }
    }
    for (let i = 0; i < run.length; i += take[i]) groups.push(run.slice(i, i + take[i]));
  }
  return groups
    .map((g, i) => ({
      words: g,
      start: g[0].start,
      end: Math.min(Math.max(...g.map((w) => w.end)) + HOLD, groups[i + 1]?.[0].start ?? clipEnd, clipEnd),
    }))
    .filter((g) => g.end > g.start);
}

/** The caption on screen at `time`, and which of its words is being said. */
export function captionAt(groups: CaptionGroup[], time: number): { group: CaptionGroup; active: number } | null {
  const group = groups.find((g) => time >= g.start && time < g.end);
  if (!group) return null;
  let active = 0;
  group.words.forEach((w, i) => { if (time >= w.start) active = i; });
  return { group, active };
}

// ── Layout ───────────────────────────────────────────────────────────────────

/**
 * Words per line: the fewest lines that fit `room`, as even as possible. When a word is too long for any
 * line, `shrink` says how much smaller the text has to be.
 */
export function wrapWords(widths: number[], space: number, room: number, maxLines = MAX_LINES): { perLine: number[]; shrink: number } {
  const n = widths.length;
  const shrink = Math.min(1, room / Math.max(...widths)); // the longest word fits first, then the lines
  const upto = [0];
  for (const w of widths) upto.push(upto[upto.length - 1] + w);
  const line = (a: number, b: number) => upto[b] - upto[a] + space * (b - a - 1);
  // best[i]: widest line and words per line for the words from i on, at the current number of lines
  let best = widths.map((_, i) => ({ widest: line(i, n), perLine: [n - i] }));
  for (let count = 1; count <= Math.min(maxLines, n); count++) {
    if (count > 1) {
      const shorter = best;
      best = Array.from({ length: n - count + 1 }, (_, i) => {
        let pick = { widest: Infinity, perLine: [] as number[] };
        for (let first = 1; first <= n - i - count + 1; first++) {
          const rest = shorter[i + first];
          const widest = Math.max(line(i, i + first), rest.widest);
          if (widest < pick.widest - 1e-9) pick = { widest, perLine: [first, ...rest.perLine] };
        }
        return pick;
      });
    }
    if (best[0].widest * shrink <= room + 1e-9) return { perLine: best[0].perLine, shrink };
  }
  return { perLine: best[0].perLine, shrink: room / best[0].widest };
}

function splitLines<T>(words: T[], perLine: number[]): T[][] {
  let from = 0;
  return perLine.map((count) => words.slice(from, (from += count)));
}

/** For when text can't be measured: capital letters at the font's average, small ones narrower. */
const estimate = (average: number): Measure => (text) =>
  [...text].reduce((sum, c) => sum + average * (c !== c.toUpperCase() ? 0.75 : 1), 0);

export type CaptionLayout = {
  /** The words of each line. */
  lines: string[][];
  /** CSS font size, line height and outline width around the letters, in preview pixels. */
  fontSize: number;
  lineHeight: number;
  outline: number;
  shadow: number;
  /** Middle of the caption, from the top of the frame. */
  y: number;
  /** How far down to move each line so its capital letters sit in the middle of it. */
  nudge: number;
};

/** Where and how large to draw a caption in a frame, or a preview of one, of that size. */
export function captionLayout(style: SubtitleStyle, words: string[], width: number, height: number, measure?: Measure): CaptionLayout {
  const font = fontOf(style.fontFamily);
  const cap = clamp(style.fontSize, MIN_SIZE, MAX_SIZE) * frameScale(width, height);
  const em = cap / font.cap;
  const widthOf = measure ?? estimate(font.average);
  const texts = words.map((w) => (style.uppercase ? w.toUpperCase() : w));
  const { perLine, shrink } = wrapWords(texts.map((t) => widthOf(t) * em), widthOf(" ") * em, width * (1 - 2 * CAPTION_MARGIN));
  const lines = splitLines(texts, perLine);
  const lineHeight = cap * shrink * LINE_PITCH;
  const edge = (lines.length * lineHeight) / 2 + height * EDGE_MARGIN;
  return {
    lines,
    fontSize: em * shrink,
    lineHeight,
    outline: (cap * shrink * clamp(style.strokeWidth, 0, MAX_OUTLINE)) / 100,
    shadow: style.shadowEnabled ? style.shadowY * frameScale(width, height) : 0,
    y: Math.max(edge, Math.min(height - edge, clamp(captionY(style), 0, 1) * height)),
    nudge: (-em * shrink * (font.ascent - font.descent - font.cap)) / 2,
  };
}

// ── Title ────────────────────────────────────────────────────────────────────

export type Title = {
  text: string;
  family: string;
  bold: boolean;
  /** CSS px on a 1080x1920 frame. */
  size: number;
  color: string;
  /** Hex, or null for no box. `boxOpacity` is 0 to 100. */
  box: string | null;
  boxOpacity: number;
  strokeColor: string;
  stroke: number;
  position: "top" | "bottom";
  customY?: number | null;
};

/** The title of an AI clip, or null when it is off. `fallback` is the AI's own title for the clip. */
export function clipTitle(style: SubtitleStyle, fallback: string): Title | null {
  if (!(style.titleEnabled ?? true)) return null;
  const opacity = style.titleBgOpacity ?? 100;
  return {
    text: style.titleText?.trim() || fallback,
    family: style.titleFontFamily ?? "Montserrat",
    bold: style.titleBold ?? true,
    size: style.titleFontSize || 48,
    color: style.titleColor ?? "#000000",
    box: (style.titleBg ?? true) && opacity > 0 ? style.titleBgColor ?? "#FFFFFF" : null,
    boxOpacity: opacity,
    strokeColor: style.titleStrokeColor ?? "#000000",
    stroke: style.titleStrokeWidth ?? 0,
    position: style.titlePosition ?? "top",
    customY: style.titleCustomY,
  };
}

export type TitleLayout = {
  lines: string[];
  fontSize: number;
  lineHeight: number;
  outline: number;
  /** The box, which is also what is kept inside the frame when there is none to see. */
  width: number;
  height: number;
  /** Middle of the box, from the top of the frame. */
  y: number;
  nudge: number;
};

/** Where and how large to draw a title in a frame, or a preview of one, of that size. */
export function titleLayout(title: Title, width: number, height: number, measure?: Measure): TitleLayout | null {
  const words = title.text.split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const font = fontOf(title.family);
  const scale = frameScale(width, height);
  const widthOf = measure ?? estimate(font.average);
  const full = clamp(title.size, 8, 200) * scale;
  const { perLine, shrink } = wrapWords(words.map((w) => widthOf(w) * full), widthOf(" ") * full, width * (1 - 2 * TITLE_MARGIN), TITLE_LINES);
  const em = full * shrink;
  const lines = splitLines(words, perLine).map((line) => line.join(" "));
  const lineHeight = em * font.cap * LINE_PITCH;
  const boxHeight = lines.length * lineHeight + 2 * TITLE_PAD_Y * em;
  const edge = boxHeight / 2 + height * EDGE_MARGIN;
  const y = title.customY != null ? clamp(title.customY, 0, 1) * height
    : title.position === "bottom" ? height * TITLE_BOTTOM - boxHeight / 2 : height * TITLE_TOP + boxHeight / 2;
  return {
    lines,
    fontSize: em,
    lineHeight,
    outline: title.stroke * scale,
    width: (Math.max(...lines.map(widthOf)) + 2 * TITLE_PAD_X) * em,
    height: boxHeight,
    y: Math.max(edge, Math.min(height - edge, y)),
    nudge: (-em * (font.ascent - font.descent - font.cap)) / 2,
  };
}
