import type { Split, ClipEdit } from "@/lib/aiClips/postSlots";
export type SubtitleStyle = {
  split?: Split;
  edit?: ClipEdit;
  // 2: sizes as described below. Missing: saved before that, see upgradeCaptionStyle in src/lib/captionStyle.ts.
  styleVersion?: number;
  preset: PresetKey | "deep_diver" | "youshaei" | "custom";
  animation: "word_highlight" | "line" | "none";
  // Font
  fontFamily: "Montserrat" | "Oswald" | "Arial" | "Anton" | "Bebas Neue" | "Poppins" | "Rubik";
  fontSize: number;       // height of a capital letter, px on a 1080x1920 frame (77 = 4% of the height)
  fontWeight: "Regular" | "Bold" | "Black";
  italic: boolean;
  underline: boolean;
  uppercase: boolean;
  // Stroke
  strokeColor: string;  // hex e.g. "#000000"
  strokeWidth: number;  // width around the letters, % of the capital letter height
  // Shadow
  shadowEnabled: boolean;
  shadowX: number;
  shadowY: number;
  shadowBlur: number;     // distances in px on a 1080x1920 frame
  // Colors
  primaryColor: string;    // hex, main text
  highlightColor: string;  // hex, active/highlighted word
  // Effects
  position: "auto" | "top" | "middle" | "bottom";
  words?: number;         // most words on screen at once, 1 to 6
  lines: 1 | 3;           // styles saved before `words`: 1 is up to three words, 3 up to six
  // Picked by the user, so choosing a preset keeps them
  sizeChosen?: boolean;
  positionChosen?: boolean;
  wordsChosen?: boolean;
  // Title overlay (optional — workflow and UI default if absent)
  titleEnabled?: boolean;
  titlePosition?: "top" | "bottom";
  titleText?: string;
  titleBg?: boolean;
  titleBgColor?: string;
  titleBgOpacity?: number;
  titleFontFamily?: "Montserrat" | "Oswald" | "Arial" | "Anton" | "Bebas Neue" | "Poppins" | "Rubik";
  titleFontSize?: number; // CSS px on a 1080x1920 frame
  titleColor?: string;
  titleBold?: boolean;
  // Custom drag positions (0–1, fraction of video height from top; overrides position/titlePosition)
  customCaptionY?: number;
  titleCustomY?: number;
  // Title stroke/outline
  titleStrokeColor?: string;
  titleStrokeWidth?: number;
};

/** The looks in the picker, in this order. "deep_diver" and "youshaei" left it; styles saved with them still work. */
export type PresetKey = "none" | "beasty" | "one_word" | "yellow" | "karaoke" | "orange" | "clean" | "pod_p";

// What the looks have in common
const LOOK = {
  styleVersion: 2,
  italic: false,
  underline: false,
  uppercase: true,
  strokeColor: "#000000",
  shadowEnabled: true,
  shadowX: 4,
  shadowY: 4,
  shadowBlur: 4,
  primaryColor: "#FFFFFF",
  position: "bottom",
  lines: 1,
} as const;

// Anton has only a Regular weight, which is heavy already
export const PRESETS: Record<PresetKey, SubtitleStyle> = {
  none: {
    ...LOOK, preset: "none", animation: "none", fontFamily: "Montserrat", fontWeight: "Black", fontSize: 77,
    strokeWidth: 8, shadowEnabled: false, highlightColor: "#04F827",
  },
  beasty: {
    ...LOOK, preset: "beasty", animation: "word_highlight", fontFamily: "Montserrat", fontWeight: "Black", fontSize: 72,
    strokeWidth: 10, highlightColor: "#FFE000", words: 3,
  },
  one_word: {
    ...LOOK, preset: "one_word", animation: "line", fontFamily: "Anton", fontWeight: "Regular", fontSize: 120,
    strokeWidth: 10, highlightColor: "#FFFFFF", words: 1,
  },
  yellow: {
    ...LOOK, preset: "yellow", animation: "line", fontFamily: "Anton", fontWeight: "Regular", fontSize: 100,
    strokeWidth: 10, primaryColor: "#FFE81A", highlightColor: "#FFE81A", words: 2,
  },
  karaoke: {
    ...LOOK, preset: "karaoke", animation: "word_highlight", fontFamily: "Montserrat", fontWeight: "Black", fontSize: 72,
    strokeWidth: 10, highlightColor: "#04F827", words: 3,
  },
  orange: {
    ...LOOK, preset: "orange", animation: "word_highlight", fontFamily: "Anton", fontWeight: "Regular", fontSize: 96,
    strokeWidth: 8, highlightColor: "#FF9F1A", words: 3,
  },
  clean: {
    ...LOOK, preset: "clean", animation: "line", fontFamily: "Poppins", fontWeight: "Bold", fontSize: 64, uppercase: false,
    strokeWidth: 5, highlightColor: "#FFFFFF", words: 4,
  },
  pod_p: {
    ...LOOK, preset: "pod_p", animation: "line", fontFamily: "Montserrat", fontWeight: "Bold", fontSize: 62, uppercase: false,
    strokeWidth: 7, highlightColor: "#FFFFFF", words: 6,
  },
};

export const PRESET_LABELS: Record<PresetKey, string> = {
  none: "No captions",
  beasty: "Gold",
  one_word: "One Word",
  yellow: "All Yellow",
  karaoke: "Green",
  orange: "Orange",
  clean: "Clean",
  pod_p: "Podcast",
};

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  ...PRESETS.beasty,
  titleEnabled: true,
  titlePosition: "top",
  titleText: "",
  titleBg: true,
  titleBgColor: "#FFFFFF",
  titleBgOpacity: 100,
  titleFontFamily: "Montserrat",
  titleFontSize: 48,
  titleColor: "#000000",
  titleBold: true,
  titleStrokeColor: "#000000",
  titleStrokeWidth: 0,
};

// ── Output format ────────────────────────────────────────────────────────────

/**
 * Output geometry for a burn. Must stay in sync with the TARGETS map in
 * .github/workflows/ai-clip-burn.yml — the value is passed through to the
 * workflow verbatim and any unknown value silently falls back to landscape.
 */
export type ConvertMode =
  | "portrait_auto"
  | "portrait_blur"
  | "portrait_crop"
  | "portrait_45"
  | "square"
  | "landscape";

/** In the order they are offered. `hint` explains the selected one. */
export const CONVERT_MODE_OPTIONS: { value: ConvertMode; label: string; hint: string }[] = [
  { value: "portrait_blur", label: "Full video + blur", hint: "Shows the whole video, with a blurred background above and below. Best for gameplay." },
  { value: "portrait_auto", label: "Follow the face",   hint: "Cuts the sides and follows the biggest face. Best for one person talking. The preview shows the middle; the finished video follows the face." },
  { value: "portrait_crop", label: "Crop the middle",   hint: "Cuts the sides and keeps the middle. Best when the action stays in the center." },
  { value: "portrait_45",   label: "4:5",               hint: "A little shorter than full screen, with the sides cut. Best for Instagram and Facebook feeds." },
  { value: "square",        label: "Square",            hint: "As wide as it is tall, with the sides cut. Best for LinkedIn and X feeds." },
  { value: "landscape",     label: "Original",          hint: "Keeps the video's own shape, with nothing cut. Best for regular YouTube videos." },
];

export const DEFAULT_CONVERT_MODE: ConvertMode = "portrait_blur";
