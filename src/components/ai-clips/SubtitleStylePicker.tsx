// src/components/ai-clips/SubtitleStylePicker.tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { SubtitleStyle, PRESETS, PRESET_LABELS } from "@/app/ai-clips/types";
import { SubtitlePreview } from "@/components/ai-clips/SubtitlePreview";
import { Prohibit } from "@phosphor-icons/react/dist/ssr";
import { supabase } from "@/app/login/supabaseClient";
import {
  LEGACY_STORAGE_KEYS,
  accountStorageKey,
  legacyDismissedKey,
  mergeByKey,
  safeGet,
  safeRemove,
  safeSet,
} from "@/lib/accountStorage";

type Tab = "presets" | "font" | "effects" | "title";

// ── Custom preset storage ─────────────────────────────────────────────────────

// Saved per account (src/lib/accountStorage.ts). The old per-browser slot is only
// offered, once, to whoever opens the picker: "Add to this account" or "Not mine".
type CustomPreset = { id: string; name: string; style: SubtitleStyle };

function parseCustomPresets(raw: string | null): CustomPreset[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw);
    return Array.isArray(data)
      ? data.filter((p) => p && typeof p.id === "string" && typeof p.name === "string" && p.style && typeof p.style === "object")
      : [];
  } catch { return []; }
}

// ── Color input ───────────────────────────────────────────────────────────────

function ColorInput({
  label,
  value,
  onChange,
}: {
  /** Read out by screen readers */
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const display = value.replace("#", "").toUpperCase().padEnd(6, "0");
  return (
    <div className="flex items-center gap-2 cursor-pointer rounded-lg has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-300/75" onClick={() => ref.current?.click()}>
      <div
        className="w-6 h-6 rounded-full border border-white/20 flex-shrink-0"
        style={{ backgroundColor: value }}
      />
      <input
        ref={ref}
        type="color"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="sr-only"
      />
      <span className="text-xs text-white/60 font-mono">{display}</span>
    </div>
  );
}

// ── Toggle ────────────────────────────────────────────────────────────────────

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      aria-label={label}
      onClick={() => onChange(!value)}
      className={`relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors ${
        value ? "bg-green-500" : "bg-white/20"
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
          value ? "translate-x-4" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

// ── Number input ──────────────────────────────────────────────────────────────

function NumInput({
  label,
  value,
  onChange,
  min = 0,
  max = 999,
  className = "",
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  className?: string;
}) {
  return (
    <input
      type="number"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(Math.max(min, Math.min(max, Number(e.target.value))))}
      className={`bg-white/5 border border-white/10 rounded-lg text-sm text-white text-center [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${className}`}
      min={min}
      max={max}
    />
  );
}

// ── Preset preview card text ──────────────────────────────────────────────────

function PresetCardText({ preset }: { preset: SubtitleStyle }) {
  if (preset.animation === "none") {
    return (
      <div className="flex flex-col items-center justify-center gap-1.5">
        <Prohibit className="w-6 h-6 text-white/25" weight="regular" />
        <span className="text-[10px] text-white/60">No captions</span>
      </div>
    );
  }

  const strokeW = Math.max(0.5, Math.round(preset.strokeWidth / 2.5));
  const baseTextStyle: React.CSSProperties = {
    fontFamily: preset.fontFamily + ", sans-serif",
    fontSize: "15px",
    fontWeight: preset.fontWeight === "Black" ? 900 : preset.fontWeight === "Bold" ? 700 : 400,
    textTransform: preset.uppercase ? "uppercase" : "none",
    WebkitTextStroke: strokeW > 0 ? `${strokeW}px ${preset.strokeColor}` : undefined,
    lineHeight: 1.3,
    paintOrder: "stroke fill" as any,
  };

  if (preset.animation === "word_highlight") {
    return (
      <p style={baseTextStyle} className="text-center px-1 leading-snug">
        <span style={{ color: preset.highlightColor }}>Caption </span>
        <span style={{ color: preset.primaryColor }}>Style</span>
      </p>
    );
  }

  return (
    <p style={{ ...baseTextStyle, color: preset.primaryColor }} className="text-center px-1 leading-snug">
      Caption Style
    </p>
  );
}

// ── Presets tab ───────────────────────────────────────────────────────────────

function PresetsTab({
  style,
  onSelect,
  customPresets,
  onSaveCustom,
  onDeleteCustom,
  legacyCount,
  onClaimLegacy,
  onDismissLegacy,
}: {
  style: SubtitleStyle;
  onSelect: (key: string, customStyle?: SubtitleStyle) => void;
  customPresets: CustomPreset[];
  onSaveCustom: (name: string) => void;
  onDeleteCustom: (id: string) => void;
  legacyCount: number;
  onClaimLegacy: () => void;
  onDismissLegacy: () => void;
}) {
  const [showSave, setShowSave] = useState(false);
  const [saveName, setSaveName] = useState("");

  const keys = Object.keys(PRESETS) as Array<keyof typeof PRESETS>;

  function handleSave() {
    if (!saveName.trim()) return;
    onSaveCustom(saveName.trim());
    setShowSave(false);
    setSaveName("");
  }

  return (
    <div className="space-y-5">
      {/* Built-in presets */}
      <div className="grid grid-cols-2 gap-2">
        {keys.map((key) => {
          const preset = PRESETS[key];
          const isSelected = style.preset === key;
          return (
            <button
              key={key}
              onClick={() => onSelect(key)}
              className={`rounded-xl overflow-hidden border-2 transition-all text-left ${
                isSelected ? "border-violet-400" : "border-white/10 hover:border-white/30"
              }`}
            >
              <div className="bg-gradient-to-b from-[#0d0d1a] to-[#111120] h-20 flex items-center justify-center px-2">
                <PresetCardText preset={preset} />
              </div>
              <div className="py-1.5 px-2 bg-[#111116] text-center">
                <span className={`text-[11px] font-medium ${isSelected ? "text-violet-300" : "text-white/60"}`}>{PRESET_LABELS[key]}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Divider */}
      <div className="border-t border-white/[0.06]" />

      {/* Custom presets section */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-xs text-white/60 font-medium">Custom Presets</p>
          {!showSave && (
            <button
              onClick={() => { setShowSave(true); setSaveName(""); }}
              className="text-[11px] text-violet-400 hover:text-violet-300 transition-colors flex items-center gap-0.5"
            >
              <span className="text-base leading-none">+</span> Save current
            </button>
          )}
        </div>

        {/* Save name input */}
        {showSave && (
          <div className="flex gap-1.5">
            <input
              type="text"
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              placeholder="Name this preset…"
              aria-label="Preset name"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSave();
                if (e.key === "Escape") setShowSave(false);
              }}
              className="flex-1 bg-[#111] border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white placeholder:text-white/50 focus:outline-none focus:border-violet-400/50"
            />
            <button
              onClick={handleSave}
              disabled={!saveName.trim()}
              className="px-2.5 py-1 rounded-lg text-xs bg-violet-500 text-white hover:bg-violet-400 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Save
            </button>
            <button
              onClick={() => setShowSave(false)}
              aria-label="Don't save"
              className="px-2 py-1 rounded-lg text-xs bg-white/5 text-white/60 hover:text-white/90 transition-colors"
            >
              ✕
            </button>
          </div>
        )}

        {legacyCount > 0 && (
          <div className="mb-2 rounded-lg bg-white/[0.05] p-2.5">
            <p className="text-xs text-white/80">
              {legacyCount} saved {legacyCount === 1 ? "preset" : "presets"} found in this browser
            </p>
            <p className="mt-0.5 text-[11px] text-white/60">Saved before presets were tied to accounts, possibly by another account.</p>
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={onClaimLegacy} className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-medium text-black hover:bg-white/90">
                Add to this account
              </button>
              <button type="button" onClick={onDismissLegacy} className="rounded-full px-2.5 py-0.5 text-[11px] text-white/60 hover:text-white">
                Not mine
              </button>
            </div>
          </div>
        )}

        {/* Empty state */}
        {customPresets.length === 0 && !showSave && legacyCount === 0 && (
          <p className="text-[11px] text-white/60 italic">No saved presets yet — tweak any style and save it here.</p>
        )}

        {/* Custom preset list */}
        <div className="space-y-1.5">
          {customPresets.map((cp) => {
            const isSelected = style.preset === "custom" && false; // custom presets don't track selection
            return (
              <div
                key={cp.id}
                className="flex items-center rounded-lg bg-white/[0.03] border border-white/10 hover:border-white/25 focus-within:border-white/25 hover:bg-white/[0.05] transition-all group"
              >
                <button
                  type="button"
                  onClick={() => onSelect("custom", cp.style)}
                  className="flex flex-1 min-w-0 items-center gap-2 px-2.5 py-2 text-left"
                >
                  {/* Color dot */}
                  <span
                    className="w-2.5 h-2.5 rounded-full flex-shrink-0 border border-white/20"
                    style={{ backgroundColor: cp.style.highlightColor ?? "#ffffff" }}
                  />
                  <span className="flex-1 text-xs text-white/70 truncate">{cp.name}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteCustom(cp.id)}
                  aria-label={`Delete preset ${cp.name}`}
                  className="px-2.5 py-2 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 focus-visible:opacity-100 text-white/60 hover:text-red-400 transition-all text-xs leading-none flex-shrink-0"
                  title="Delete preset"
                >
                  ✕
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── Font picker bar ───────────────────────────────────────────────────────────

type FontFamily = SubtitleStyle["fontFamily"];

const FONT_OPTIONS: Array<{ value: FontFamily; label: string; weight: number }> = [
  { value: "Montserrat", label: "Montserrat", weight: 700 },
  { value: "Oswald",     label: "Oswald",     weight: 700 },
  { value: "Anton",      label: "Anton",      weight: 400 },
  { value: "Bebas Neue", label: "Bebas Neue", weight: 400 },
  { value: "Poppins",    label: "Poppins",    weight: 700 },
  { value: "Rubik",      label: "Rubik",      weight: 700 },
  { value: "Arial",      label: "Arial",      weight: 700 },
];

function FontPicker({
  value,
  onChange,
}: {
  value: FontFamily;
  onChange: (v: FontFamily) => void;
}) {
  return (
    <div className="flex gap-1.5 overflow-x-auto pb-1" style={{ scrollbarWidth: "thin", scrollbarColor: "rgba(255,255,255,0.1) transparent" }}>
      {FONT_OPTIONS.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            onClick={() => onChange(opt.value)}
            className={`flex-shrink-0 w-[96px] flex flex-col items-center justify-center gap-1 rounded-xl border py-3 px-2 transition-all ${
              active
                ? "border-violet-400 bg-violet-400/10"
                : "border-white/10 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06]"
            }`}
          >
            <span
              className="text-xs leading-tight font-bold tracking-tight whitespace-nowrap"
              style={{
                fontFamily: `${opt.value}, sans-serif`,
                fontWeight: opt.weight,
                color: active ? "#a78bfa" : "rgba(255,255,255,0.85)",
              }}
            >
              {opt.label}
            </span>
            <span
              className="text-[10px] leading-tight whitespace-nowrap"
              style={{
                fontFamily: `${opt.value}, sans-serif`,
                color: "rgba(255,255,255,0.6)",
              }}
            >
              Aa Bb 123
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ── Font tab ──────────────────────────────────────────────────────────────────

function FontTab({
  style,
  onUpdate,
}: {
  style: SubtitleStyle;
  onUpdate: <K extends keyof SubtitleStyle>(key: K, val: SubtitleStyle[K]) => void;
}) {
  return (
    <div className="space-y-4">
      <p className="text-sm font-medium text-white">Caption font</p>

      {/* Font family picker */}
      <FontPicker
        value={style.fontFamily}
        onChange={(v) => onUpdate("fontFamily", v)}
      />

      {/* Size slider */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <p className="text-xs text-white/60">Size</p>
          <span className="text-[11px] text-white/60 tabular-nums">{style.fontSize}px</span>
        </div>
        <input
          type="range" min={8} max={120} step={1}
          aria-label="Caption size"
          value={style.fontSize}
          onChange={(e) => onUpdate("fontSize", Number(e.target.value))}
          className="w-full accent-violet-400"
        />
      </div>

      {/* Weight */}
      <div className="space-y-1.5">
        <p className="text-xs text-white/60">Weight</p>
        <select
          aria-label="Caption weight"
          value={style.fontWeight}
          onChange={(e) => onUpdate("fontWeight", e.target.value as SubtitleStyle["fontWeight"])}
          className="w-full bg-[#1a1a1a] border border-white/10 rounded-lg px-2 py-1.5 text-sm text-white"
        >
          <option value="Regular" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Regular</option>
          <option value="Bold" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Bold</option>
          <option value="Black" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Extra Bold</option>
        </select>
      </div>

      {/* Text color */}
      <div className="space-y-1.5">
        <p className="text-xs text-white/60">Text color</p>
        <ColorInput label="Text color" value={style.primaryColor} onChange={(v) => onUpdate("primaryColor", v)} />
      </div>

      {/* Style toggles */}
      <div className="space-y-1.5">
        <p className="text-xs text-white/60">Style</p>
        <div className="flex items-center gap-2">
          <button
            onClick={() => onUpdate("italic", !style.italic)}
            aria-pressed={!!style.italic}
            className={`px-3 py-1.5 rounded-lg text-xs border transition-colors italic font-medium ${
              style.italic ? "bg-white/15 border-white/20 text-white" : "border-white/10 text-white/60 hover:text-white/90"
            }`}
          >
            Italic
          </button>
          <button
            onClick={() => onUpdate("underline", !style.underline)}
            aria-pressed={!!style.underline}
            className={`px-3 py-1.5 rounded-lg text-xs border transition-colors underline font-medium ${
              style.underline ? "bg-white/15 border-white/20 text-white" : "border-white/10 text-white/60 hover:text-white/90"
            }`}
          >
            Underline
          </button>
          <button
            onClick={() => onUpdate("uppercase", !style.uppercase)}
            aria-pressed={!!style.uppercase}
            className={`px-3 py-1.5 rounded-lg text-xs border transition-colors font-medium ${
              style.uppercase ? "bg-white/15 border-white/20 text-white" : "border-white/10 text-white/60 hover:text-white/90"
            }`}
          >
            ALL CAPS
          </button>
        </div>
      </div>

      {/* Outline */}
      <div className="space-y-1.5">
        <p className="text-xs text-white/60">Outline (stroke)</p>
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <ColorInput label="Outline color" value={style.strokeColor} onChange={(v) => onUpdate("strokeColor", v)} />
            <input
              type="range" min={0} max={20} step={1}
              aria-label="Outline width"
              value={style.strokeWidth}
              onChange={(e) => onUpdate("strokeWidth", Number(e.target.value))}
              className="flex-1 accent-violet-400"
            />
            <span className="text-[11px] text-white/60 w-5 tabular-nums text-right">{style.strokeWidth}</span>
          </div>
        </div>
      </div>

      {/* Drop shadow */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs text-white/60">Drop shadow</p>
            <p className="text-[10px] text-white/60">Adds shadow behind text for readability</p>
          </div>
          <Toggle label="Drop shadow" value={style.shadowEnabled} onChange={(v) => onUpdate("shadowEnabled", v)} />
        </div>
        {style.shadowEnabled && (
          <div className="flex items-center gap-4 ml-2">
            <div className="flex flex-col items-center gap-0.5">
              <NumInput label="Shadow distance" value={style.shadowY} onChange={(v) => onUpdate("shadowY", v)} min={0} max={20} className="w-10 px-1 py-1 text-xs" />
              <span className="text-[9px] text-white/60">depth</span>
            </div>
            <div className="flex flex-col items-center gap-0.5">
              <NumInput label="Shadow blur" value={style.shadowBlur} onChange={(v) => onUpdate("shadowBlur", v)} min={0} max={20} className="w-10 px-1 py-1 text-xs" />
              <span className="text-[9px] text-white/60">softness</span>
            </div>
          </div>
        )}
      </div>

      {/* Highlight color */}
      {style.animation === "word_highlight" && (
        <div className="space-y-1.5">
          <p className="text-xs text-white/60">Highlight color</p>
          <p className="text-[10px] text-white/60">Color of the active spoken word</p>
          <ColorInput label="Highlighted word color" value={style.highlightColor} onChange={(v) => onUpdate("highlightColor", v)} />
        </div>
      )}
    </div>
  );
}

// ── Effects tab ───────────────────────────────────────────────────────────────

function EffectsTab({
  style,
  onUpdate,
}: {
  style: SubtitleStyle;
  onUpdate: <K extends keyof SubtitleStyle>(key: K, val: SubtitleStyle[K]) => void;
}) {
  const segBtn = (active: boolean) =>
    `px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
      active ? "bg-white text-black" : "text-white/60 hover:text-white/90"
    }`;

  return (
    <div className="space-y-5">
      {/* Position */}
      <div className="space-y-2">
        <p className="text-xs text-white/60">Position</p>
        <div className="flex gap-1 flex-wrap">
          {(["auto", "top", "middle", "bottom"] as const).map((p) => (
            <button
              key={p}
              onClick={() => onUpdate("position", p)}
              aria-pressed={style.position === p}
              className={segBtn(style.position === p)}
            >
              {p.charAt(0).toUpperCase() + p.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Animation */}
      <div className="space-y-2">
        <p className="text-xs text-white/60">Animation</p>
        <select
          aria-label="Caption animation"
          value={style.animation}
          onChange={(e) =>
            onUpdate("animation", e.target.value as SubtitleStyle["animation"])
          }
          className="w-full bg-[#1a1a1a] border border-white/10 rounded-lg px-3 py-2 text-sm text-white"
        >
          <option value="word_highlight" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Bounce (Word Highlight)</option>
          <option value="line" style={{ backgroundColor: "#1a1a1a", color: "white" }}>Line by Line</option>
          <option value="none" style={{ backgroundColor: "#1a1a1a", color: "white" }}>None</option>
        </select>
      </div>

      {/* Lines */}
      {style.animation !== "none" && (
        <div className="space-y-2">
          <p className="text-xs text-white/60">Lines</p>
          <div className="flex gap-1">
            <button
              onClick={() => onUpdate("lines", 3)}
              aria-pressed={style.lines === 3}
              className={segBtn(style.lines === 3)}
            >
              Three lines
            </button>
            <button
              onClick={() => onUpdate("lines", 1)}
              aria-pressed={style.lines === 1}
              className={segBtn(style.lines === 1)}
            >
              One line
            </button>
          </div>
        </div>
      )}

      {/* Highlighted word color */}
      {style.animation === "word_highlight" && (
        <div className="flex items-center justify-between">
          <p className="text-xs text-white/60">Highlighted word color</p>
          <ColorInput
            label="Highlighted word color"
            value={style.highlightColor}
            onChange={(v) => onUpdate("highlightColor", v)}
          />
        </div>
      )}
    </div>
  );
}

// ── Title tab ─────────────────────────────────────────────────────────────────

function TitleTab({
  style,
  onUpdate,
}: {
  style: SubtitleStyle;
  onUpdate: <K extends keyof SubtitleStyle>(key: K, val: SubtitleStyle[K]) => void;
}) {
  const segBtn = (active: boolean) =>
    `px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
      active ? "bg-white text-black" : "text-white/60 hover:text-white/90"
    }`;

  const titleEnabled = style.titleEnabled ?? true;

  return (
    <div className="space-y-4">
      {/* On/off */}
      <div className="flex items-center justify-between">
        <span className="text-sm text-white/70 font-medium">Title card</span>
        <Toggle label="Title card" value={titleEnabled} onChange={(v) => onUpdate("titleEnabled", v)} />
      </div>

      {titleEnabled && (
        <>
          {/* Custom text */}
          <div className="space-y-1.5">
            <p className="text-xs text-white/60">Title text</p>
            <input
              type="text"
              aria-label="Title text"
              value={style.titleText ?? ""}
              onChange={(e) => onUpdate("titleText", e.target.value)}
              placeholder="Leave blank to use AI-generated title"
              className="w-full bg-[#111111] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder:text-white/50 focus:outline-none focus:border-white/25"
            />
          </div>

          {/* Position */}
          <div className="space-y-2">
            <p className="text-xs text-white/60">Position</p>
            <div className="flex gap-1">
              {(["top", "bottom"] as const).map((p) => (
                <button key={p} onClick={() => onUpdate("titlePosition", p)}
                  aria-pressed={(style.titlePosition ?? "top") === p}
                  className={segBtn((style.titlePosition ?? "top") === p)}>
                  {p.charAt(0).toUpperCase() + p.slice(1)}
                </button>
              ))}
            </div>
          </div>

          {/* Background */}
          <div className="space-y-2">
            <p className="text-xs text-white/60">Background</p>
            <div className="flex items-center gap-3">
              <ColorInput label="Title background color" value={style.titleBgColor ?? "#FFFFFF"} onChange={(v) => onUpdate("titleBgColor", v)} />
              <div className="flex items-center gap-1.5 flex-1">
                <input
                  type="range" min={0} max={100}
                  aria-label="Title background opacity"
                  value={style.titleBgOpacity ?? 100}
                  onChange={(e) => onUpdate("titleBgOpacity", Number(e.target.value))}
                  className="flex-1 accent-violet-400"
                />
                <span className="text-[11px] text-white/60 w-8 tabular-nums text-right">{style.titleBgOpacity ?? 100}%</span>
              </div>
            </div>
            <p className="text-[10px] text-white/60 ml-0.5">Set opacity to 0% to remove the background box</p>
          </div>

          {/* Font */}
          <div className="space-y-3">
            <p className="text-xs text-white/60">Font</p>
            <FontPicker
              value={(style.titleFontFamily ?? "Montserrat") as FontFamily}
              onChange={(v) => onUpdate("titleFontFamily", v)}
            />

            {/* Text color + bold */}
            <div className="space-y-1.5">
              <p className="text-xs text-white/60">Text color</p>
              <div className="flex items-center gap-3">
                <ColorInput label="Title text color" value={style.titleColor ?? "#000000"} onChange={(v) => onUpdate("titleColor", v)} />
                <div className="flex items-center gap-1.5 ml-auto">
                  <Toggle label="Bold title" value={style.titleBold ?? true} onChange={(v) => onUpdate("titleBold", v)} />
                  <span className="text-xs text-white/60">Bold</span>
                </div>
              </div>
            </div>

            {/* Title size slider */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <p className="text-xs text-white/60">Size</p>
                <span className="text-[11px] text-white/60 tabular-nums">{style.titleFontSize ?? 48}px</span>
              </div>
              <input
                type="range" min={12} max={120} step={1}
                aria-label="Title size"
                value={style.titleFontSize ?? 48}
                onChange={(e) => onUpdate("titleFontSize", Number(e.target.value))}
                className="w-full accent-violet-400"
              />
            </div>

            {/* Title stroke/outline */}
            <div className="space-y-1.5">
              <p className="text-xs text-white/60">Outline (stroke)</p>
              <div className="flex items-center gap-2">
                <ColorInput label="Title outline color" value={style.titleStrokeColor ?? "#000000"} onChange={(v) => onUpdate("titleStrokeColor", v)} />
                <input
                  type="range" min={0} max={16} step={1}
                  aria-label="Title outline width"
                  value={style.titleStrokeWidth ?? 0}
                  onChange={(e) => onUpdate("titleStrokeWidth", Number(e.target.value))}
                  className="flex-1 accent-violet-400"
                />
                <span className="text-[11px] text-white/60 w-5 tabular-nums text-right">{style.titleStrokeWidth ?? 0}</span>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ── Main export ───────────────────────────────────────────────────────────────

export function SubtitleStylePicker({
  style,
  onChange,
  hideTitleTab = false,
  sourceFile = null,
}: {
  style: SubtitleStyle;
  onChange: (s: SubtitleStyle) => void;
  hideTitleTab?: boolean;
  sourceFile?: File | null;
}) {
  const [tab, setTab] = useState<Tab>("presets");
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>([]);
  const [legacyPresets, setLegacyPresets] = useState<CustomPreset[]>([]);
  const [userId, setUserId] = useState<string | null>(null);

  // Build a Blob URL for the source file so the preview can show actual video
  // frames behind the captions. Cleaned up on file change / unmount to avoid
  // leaking the underlying file reference.
  //
  // Cap at 2 GB — for larger files Chrome's <video> element + a concurrent
  // audio extraction pass both holding read references to the same big file
  // can blow past the tab's memory budget and crash the page (NotReadableError).
  const PREVIEW_MAX_BYTES = 2 * 1024 * 1024 * 1024;
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const previewSkippedForSize = !!sourceFile && sourceFile.size > PREVIEW_MAX_BYTES;
  useEffect(() => {
    if (!sourceFile || sourceFile.size > PREVIEW_MAX_BYTES) {
      setVideoUrl(null);
      return;
    }
    const url = URL.createObjectURL(sourceFile);
    setVideoUrl(url);
    return () => { URL.revokeObjectURL(url); };
  }, [sourceFile]);

  useEffect(() => {
    let cancelled = false;
    supabase.auth.getSession().then(({ data }) => {
      const uid = data.session?.user?.id ?? null;
      if (cancelled || !uid) return;
      setUserId(uid);
      setCustomPresets(parseCustomPresets(safeGet(window.localStorage, accountStorageKey(LEGACY_STORAGE_KEYS.subtitlePresets, uid))));
      setLegacyPresets(
        safeGet(window.localStorage, legacyDismissedKey(uid, "subtitles"))
          ? []
          : parseCustomPresets(safeGet(window.localStorage, LEGACY_STORAGE_KEYS.subtitlePresets))
      );
    });
    return () => { cancelled = true; };
  }, []);

  function saveOwnPresets(updated: CustomPreset[]) {
    if (!userId) return;
    safeSet(window.localStorage, accountStorageKey(LEGACY_STORAGE_KEYS.subtitlePresets, userId), JSON.stringify(updated));
  }

  function claimLegacyPresets() {
    const merged = mergeByKey(customPresets, legacyPresets, (p) => p.id);
    setCustomPresets(merged);
    saveOwnPresets(merged);
    safeRemove(window.localStorage, LEGACY_STORAGE_KEYS.subtitlePresets);
    setLegacyPresets([]);
  }

  function dismissLegacyPresets() {
    if (userId) safeSet(window.localStorage, legacyDismissedKey(userId, "subtitles"), "1");
    setLegacyPresets([]);
  }

  function update<K extends keyof SubtitleStyle>(key: K, val: SubtitleStyle[K]) {
    onChange({ ...style, [key]: val, preset: "custom" });
  }

  function applyPreset(key: string, customStyle?: SubtitleStyle) {
    if (customStyle) {
      onChange({ ...customStyle, preset: "custom" });
      return;
    }
    onChange({
      ...PRESETS[key as keyof typeof PRESETS],
      titleEnabled: style.titleEnabled ?? true,
      titleText: style.titleText,
      titlePosition: style.titlePosition,
      titleBg: style.titleBg,
      titleBgColor: style.titleBgColor,
      titleBgOpacity: style.titleBgOpacity,
      titleFontFamily: style.titleFontFamily,
      titleFontSize: style.titleFontSize,
      titleColor: style.titleColor,
      titleBold: style.titleBold,
      titleStrokeColor: style.titleStrokeColor,
      titleStrokeWidth: style.titleStrokeWidth,
    });
  }

  function saveCustomPreset(name: string) {
    const newPreset: CustomPreset = {
      id: Date.now().toString(),
      name,
      style: { ...style },
    };
    const updated = [...customPresets, newPreset];
    setCustomPresets(updated);
    saveOwnPresets(updated);
  }

  function deleteCustomPreset(id: string) {
    const updated = customPresets.filter((p) => p.id !== id);
    setCustomPresets(updated);
    saveOwnPresets(updated);
  }

  const tabCls = (t: Tab) =>
    `px-3 py-2.5 text-sm font-medium transition-colors ${
      tab === t
        ? "text-white border-b-2 border-white"
        : "text-white/60 hover:text-white/90 border-b-2 border-transparent"
    }`;

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] overflow-hidden">
      {/* Tabs */}
      <div className="flex border-b border-white/10">
        <button className={tabCls("presets")} onClick={() => setTab("presets")}>
          Presets
        </button>
        <button className={tabCls("font")} onClick={() => setTab("font")}>
          Font
        </button>
        <button className={tabCls("effects")} onClick={() => setTab("effects")}>
          Effects
        </button>
        {!hideTitleTab && (
          <button className={tabCls("title")} onClick={() => setTab("title")}>
            Title
          </button>
        )}
      </div>

      <div className="p-4">
        {tab === "presets" && (
          <PresetsTab
            style={style}
            onSelect={applyPreset}
            customPresets={customPresets}
            onSaveCustom={saveCustomPreset}
            onDeleteCustom={deleteCustomPreset}
            legacyCount={legacyPresets.length}
            onClaimLegacy={claimLegacyPresets}
            onDismissLegacy={dismissLegacyPresets}
          />
        )}
        {tab === "font" && <FontTab style={style} onUpdate={update} />}
        {tab === "effects" && <EffectsTab style={style} onUpdate={update} />}
        {tab === "title" && <TitleTab style={style} onUpdate={update} />}
      </div>

      {/* Live preview strip
          - When a source file is loaded: render a 9:16 vertical preview with
            the video playing in the background and captions / title overlaid,
            mimicking the burned-in output format.
          - When no source file: fall back to the previous text-only stripped-down
            preview (used in flows where there's no video yet, like editing
            standalone presets). */}
      {videoUrl ? (
        <div className="mx-4 mb-4 flex justify-center">
          <div className="relative aspect-[9/16] w-[180px] rounded-lg overflow-hidden bg-black border border-white/10">
            <video
              src={videoUrl}
              muted
              loop
              autoPlay
              playsInline
              className="absolute inset-0 w-full h-full object-cover"
            />
            {/* Title overlay (top) */}
            {(style.titleEnabled ?? true) && (
              <div className="absolute top-2 left-0 right-0 flex justify-center pointer-events-none px-2">
                <p
                  className="text-center leading-tight"
                  style={{
                    fontSize: "10px",
                    color: style.titleColor ?? "#000000",
                    fontWeight: (style.titleBold ?? true) ? 900 : 400,
                    fontFamily: (style.titleFontFamily ?? "Montserrat") + ", sans-serif",
                    WebkitTextStroke: (style.titleStrokeWidth ?? 0) > 0 ? `${style.titleStrokeWidth}px ${style.titleStrokeColor ?? "#000000"}` : undefined,
                    background: (style.titleBg ?? true) && (style.titleBgOpacity ?? 100) > 0
                      ? `rgba(${parseInt((style.titleBgColor ?? "#ffffff").slice(1,3),16)},${parseInt((style.titleBgColor ?? "#ffffff").slice(3,5),16)},${parseInt((style.titleBgColor ?? "#ffffff").slice(5,7),16)},${(style.titleBgOpacity ?? 100)/100})`
                      : undefined,
                    borderRadius: "4px",
                    padding: "2px 6px",
                    paintOrder: "stroke fill" as any,
                  }}
                >
                  {style.titleText?.trim() || "Title Preview"}
                </p>
              </div>
            )}
            {/* Caption overlay (positioned per style.position) */}
            {style.animation !== "none" && (
              <SubtitlePreview style={style} preview />
            )}
          </div>
        </div>
      ) : (
        <div className="mx-4 mb-4 space-y-1">
          {previewSkippedForSize && (
            <p className="text-[10px] text-white/60 text-center pb-1">
              Live video preview disabled for files over 2 GB to avoid memory issues. Caption styling will still be applied.
            </p>
          )}
          {(style.titleEnabled ?? true) && (
            <div className="relative rounded-lg bg-black/30 border border-white/10 overflow-hidden flex items-center justify-center px-3 py-1.5">
              <p
                className="text-center text-[10px] leading-tight"
                style={{
                  color: style.titleColor ?? "#000000",
                  fontWeight: (style.titleBold ?? true) ? 900 : 400,
                  fontFamily: (style.titleFontFamily ?? "Montserrat") + ", sans-serif",
                  WebkitTextStroke: (style.titleStrokeWidth ?? 0) > 0 ? `${style.titleStrokeWidth}px ${style.titleStrokeColor ?? "#000000"}` : undefined,
                  background: (style.titleBg ?? true) && (style.titleBgOpacity ?? 100) > 0
                    ? `rgba(${parseInt((style.titleBgColor ?? "#ffffff").slice(1,3),16)},${parseInt((style.titleBgColor ?? "#ffffff").slice(3,5),16)},${parseInt((style.titleBgColor ?? "#ffffff").slice(5,7),16)},${(style.titleBgOpacity ?? 100)/100})`
                    : undefined,
                  borderRadius: "4px",
                  padding: "1px 6px",
                  paintOrder: "stroke fill" as any,
                }}
              >
                {style.titleText?.trim() || "Title Preview"}
              </p>
            </div>
          )}
          {style.animation !== "none" && (
            <div className="relative h-20 rounded-lg bg-black/40 border border-white/10 overflow-hidden flex items-center justify-center">
              <SubtitlePreview style={style} preview positionY={0.5} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
