export type SubtitleStyle = {
  // 2: sizes as described below. Missing: saved before that, see upgradeCaptionStyle in src/lib/captionStyle.ts.
  styleVersion?: number;
  preset: "none" | "karaoke" | "beasty" | "deep_diver" | "youshaei" | "pod_p" | "custom";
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
  lines: 1 | 3;           // 1: two or three words at a time, 3: up to six
  // Picked by the user, so choosing a preset keeps them
  sizeChosen?: boolean;
  positionChosen?: boolean;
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

export type PresetKey = "none" | "karaoke" | "beasty" | "deep_diver" | "youshaei" | "pod_p";

export const PRESETS: Record<PresetKey, SubtitleStyle> = {
  none: {
    preset: "none",
    styleVersion: 2,
    animation: "none",
    fontFamily: "Montserrat",
    fontSize: 77,
    fontWeight: "Black",
    italic: false,
    underline: false,
    uppercase: true,
    strokeColor: "#000000",
    strokeWidth: 8,
    shadowEnabled: false,
    shadowX: 4,
    shadowY: 4,
    shadowBlur: 4,
    primaryColor: "#FFFFFF",
    highlightColor: "#04F827",
    position: "bottom",
    lines: 1,
  },
  karaoke: {
    preset: "karaoke",
    styleVersion: 2,
    animation: "word_highlight",
    fontFamily: "Montserrat",
    fontSize: 77,
    fontWeight: "Black",
    italic: false,
    underline: false,
    uppercase: true,
    strokeColor: "#000000",
    strokeWidth: 8,
    shadowEnabled: true,
    shadowX: 4,
    shadowY: 4,
    shadowBlur: 4,
    primaryColor: "#FFFFFF",
    highlightColor: "#04F827",
    position: "bottom",
    lines: 1,
  },
  beasty: {
    preset: "beasty",
    styleVersion: 2,
    animation: "word_highlight",
    fontFamily: "Montserrat",
    fontSize: 84,
    fontWeight: "Black",
    italic: false,
    underline: false,
    uppercase: true,
    strokeColor: "#000000",
    strokeWidth: 8,
    shadowEnabled: false,
    shadowX: 4,
    shadowY: 4,
    shadowBlur: 4,
    primaryColor: "#FFFFFF",
    highlightColor: "#FFFD03",
    position: "bottom",
    lines: 1,
  },
  deep_diver: {
    preset: "deep_diver",
    styleVersion: 2,
    animation: "word_highlight",
    fontFamily: "Montserrat",
    fontSize: 68,
    fontWeight: "Bold",
    italic: false,
    underline: false,
    uppercase: false,
    strokeColor: "#000000",
    strokeWidth: 7,
    shadowEnabled: false,
    shadowX: 4,
    shadowY: 4,
    shadowBlur: 4,
    primaryColor: "#FFFFFF",
    highlightColor: "#00FFFF",
    position: "middle",
    lines: 3,
  },
  youshaei: {
    preset: "youshaei",
    styleVersion: 2,
    animation: "word_highlight",
    fontFamily: "Oswald",
    fontSize: 84,
    fontWeight: "Bold",
    italic: false,
    underline: false,
    uppercase: true,
    strokeColor: "#000000",
    strokeWidth: 8,
    shadowEnabled: true,
    shadowX: 4,
    shadowY: 4,
    shadowBlur: 4,
    primaryColor: "#04F827",
    highlightColor: "#FFFD03",
    position: "bottom",
    lines: 1,
  },
  pod_p: {
    preset: "pod_p",
    styleVersion: 2,
    animation: "line",
    fontFamily: "Montserrat",
    fontSize: 68,
    fontWeight: "Bold",
    italic: false,
    underline: false,
    uppercase: false,
    strokeColor: "#000000",
    strokeWidth: 7,
    shadowEnabled: false,
    shadowX: 4,
    shadowY: 4,
    shadowBlur: 4,
    primaryColor: "#FFFFFF",
    highlightColor: "#FFFFFF",
    position: "bottom",
    lines: 3,
  },
};

export const PRESET_LABELS: Record<PresetKey, string> = {
  none: "No captions",
  karaoke: "Karaoke",
  beasty: "Beasty",
  deep_diver: "Deep Diver",
  youshaei: "Youshaei",
  pod_p: "Pod P",
};

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  ...PRESETS.karaoke,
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

export const CONVERT_MODE_OPTIONS: { value: ConvertMode; label: string; hint: string }[] = [
  { value: "portrait_auto", label: "9:16 Auto",  hint: "Crop follows the speaker" },
  { value: "portrait_blur", label: "9:16 Blur",  hint: "Full frame over a blurred background" },
  { value: "portrait_crop", label: "9:16 Crop",  hint: "Static centre crop" },
  { value: "portrait_45",   label: "4:5",        hint: "Feed-friendly portrait" },
  { value: "square",        label: "1:1",        hint: "Square" },
  { value: "landscape",     label: "16:9",       hint: "Original framing, untouched" },
];
