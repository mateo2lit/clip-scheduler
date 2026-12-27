"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CONVERT_MODE_OPTIONS, PRESETS, type ConvertMode, type PresetKey, type SubtitleStyle } from "@/app/ai-clips/types";
import { MAX_SIZE, MIN_SIZE, applyPreset, changeStyle, pickedPosition, sizeLabel } from "@/lib/captionStyle";
import { LookCard, SelectedMark, SubtitleStylePicker, Toggle, WordsOnScreen } from "@/components/ai-clips/SubtitleStylePicker";
import { CaretDown, SlidersHorizontal } from "@phosphor-icons/react/dist/ssr";

const LOOKS = Object.keys(PRESETS) as PresetKey[];
const POSITIONS = [["top", "Top"], ["middle", "Middle"], ["bottom", "Bottom"]] as const;

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-300";

const choice = (active: boolean) =>
  `h-9 min-w-9 rounded-lg border px-2.5 text-xs font-medium transition-colors ${FOCUS} ${
    active ? "border-violet-400 bg-violet-600 text-white" : "border-white/10 bg-white/5 text-white/70 hover:border-white/25 hover:text-white"
  }`;

/** Cards that scroll sideways when they don't fit, up to the edges of the box, with the selected one in view. */
function CardRow({ selected, children }: { selected: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = ref.current;
    const card = row?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!row || !card) return;
    const r = row.getBoundingClientRect();
    const c = card.getBoundingClientRect();
    if (c.left < r.left || c.right > r.right) row.scrollLeft += c.left + c.width / 2 - (r.left + r.width / 2);
  }, [selected]);
  return (
    <div ref={ref} className="scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4 py-1 sm:-mx-5 sm:px-5">
      {children}
    </div>
  );
}

/** What a shape does to a wide video: the bright part is what stays. */
function ShapeDiagram({ shape }: { shape: ConvertMode }) {
  const clip = useId();
  // The wide video, 64 x 36, with somebody right of the middle
  const scene = (
    <>
      <rect x="8" y="10" width="64" height="36" fill="#5b4bb5" />
      <path d="M8 46V36l12-10 12 12 8-6 14 14Z" fill="#40348a" />
      <circle cx="52" cy="25" r="5" fill="#f5d6ba" />
      <path d="M43 46c0-9 4-13 9-13s9 4 9 13Z" fill="#fbbf24" />
    </>
  );
  if (shape === "portrait_blur") {
    return (
      <svg viewBox="0 0 80 56" className="h-14 w-20" aria-hidden="true">
        <clipPath id={clip}><rect x="24.5" y="1" width="31" height="54" rx="3" /></clipPath>
        <filter id={`${clip}-blur`}><feGaussianBlur stdDeviation="2.2" /></filter>
        <g clipPath={`url(#${clip})`}>
          <g opacity="0.55" filter={`url(#${clip}-blur)`} transform="translate(-22 -14) scale(1.5)">{scene}</g>
        </g>
        <svg x="24.5" y="19.3" width="31" height="17.4" viewBox="8 10 64 36">{scene}</svg>
        <rect x="24.5" y="1" width="31" height="54" rx="3" fill="none" stroke="#c4b5fd" strokeWidth="1.5" />
      </svg>
    );
  }
  const kept = { portrait_auto: [42, 20], portrait_crop: [30, 20], portrait_45: [25.6, 28.8], square: [22, 36], landscape: [8, 64] }[shape];
  return (
    <svg viewBox="0 0 80 56" className="h-14 w-20" aria-hidden="true">
      <clipPath id={clip}><rect x={kept[0]} y="10" width={kept[1]} height="36" /></clipPath>
      <g opacity="0.3">{scene}</g>
      <g clipPath={`url(#${clip})`}>{scene}</g>
      <rect x={kept[0]} y="10" width={kept[1]} height="36" rx="1.5" fill="none" stroke="#c4b5fd" strokeWidth="1.5" />
      {shape === "portrait_auto" && (
        <path d="M37 24.5 33.5 28l3.5 3.5M67 24.5l3.5 3.5-3.5 3.5" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

/** How every clip on the page looks: captions, shape and title, with the full settings underneath. */
export function ClipStyleBox({ style, onChange, shape, onShape }: {
  style: SubtitleStyle;
  onChange: (style: SubtitleStyle) => void;
  shape: ConvertMode;
  onShape: (shape: ConvertMode) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const captionsOn = style.animation !== "none";
  const position = pickedPosition(style);

  return (
    <section aria-labelledby={`${id}-title`} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h2 id={`${id}-title`} className="text-base font-semibold text-white">Clip style</h2>
        <p className="text-xs text-white/60">Applies to every clip on this page</p>
      </div>

      {/* Captions */}
      <div role="group" aria-labelledby={`${id}-captions`} className="mt-4">
        <div className="mb-1 flex flex-wrap items-baseline gap-x-2">
          <h3 id={`${id}-captions`} className="text-sm font-medium text-white/90">Captions</h3>
          <p className="text-xs text-white/60">Pick a ready-made look</p>
        </div>
        <CardRow selected={captionsOn ? style.preset : "none"}>
          {LOOKS.map((look) => (
            <LookCard
              key={look}
              look={look}
              active={look === "none" ? !captionsOn : captionsOn && style.preset === look}
              onClick={() => onChange(applyPreset(style, look))}
              className="w-[104px] flex-shrink-0 lg:w-auto lg:flex-1"
            />
          ))}
        </CardRow>
        {captionsOn && (
          <div className="mt-2 flex flex-col gap-x-8 gap-y-3 rounded-xl bg-white/[0.04] p-3 sm:flex-row sm:flex-wrap">
            <div>
              <p className="mb-1.5 text-xs text-white/70">Words at a time</p>
              <WordsOnScreen style={style} onPick={(n) => onChange(changeStyle(style, "words", n))} buttonClass={choice} />
            </div>
            <div>
              <p className="mb-1.5 text-xs text-white/70">Size</p>
              <div className="flex h-9 items-center gap-2 text-white/70">
                <span aria-hidden="true" className="text-xs font-bold">A</span>
                <input
                  type="range" min={MIN_SIZE} max={MAX_SIZE} step={1} value={style.fontSize}
                  aria-label="Caption size"
                  aria-valuetext={`Capital letters ${sizeLabel(style.fontSize)} of the video height`}
                  onChange={(e) => onChange(changeStyle(style, "fontSize", Number(e.target.value)))}
                  className="h-9 w-40 accent-violet-400"
                />
                <span aria-hidden="true" className="text-xl font-bold">A</span>
              </div>
            </div>
            <div>
              <p className="mb-1.5 text-xs text-white/70">Position</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <div role="group" aria-label="Caption position" className="flex gap-1">
                  {POSITIONS.map(([value, label]) => (
                    <button key={value} type="button" aria-pressed={position === value} onClick={() => onChange(changeStyle(style, "position", value))} className={choice(position === value)}>
                      {label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-white/60">or drag the captions on any clip</p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Video shape */}
      <div role="group" aria-labelledby={`${id}-shape`} className="mt-5">
        <h3 id={`${id}-shape`} className="mb-1 text-sm font-medium text-white/90">Video shape</h3>
        <CardRow selected={shape}>
          {CONVERT_MODE_OPTIONS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={shape === value}
              aria-describedby={shape === value ? `${id}-hint` : undefined}
              onClick={() => onShape(value)}
              className={`relative flex w-[120px] flex-shrink-0 flex-col lg:w-auto lg:flex-1 items-center gap-1.5 rounded-xl border bg-[#0d0d14] pb-2 pt-2.5 text-xs font-medium transition-colors ${FOCUS} ${
                shape === value ? "border-violet-400 text-violet-200 ring-1 ring-violet-400" : "border-white/10 text-white/70 hover:border-white/30"
              }`}
            >
              <ShapeDiagram shape={value} />
              {label}
              {shape === value && <SelectedMark />}
            </button>
          ))}
        </CardRow>
        <p id={`${id}-hint`} aria-live="polite" className="mt-1.5 text-xs leading-relaxed text-white/70">
          {CONVERT_MODE_OPTIONS.find((o) => o.value === shape)?.hint}
        </p>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-white/[0.06] pt-3">
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium text-white/90">
          Show title
          <Toggle label="Show title" value={style.titleEnabled ?? true} onChange={(on) => onChange(changeStyle(style, "titleEnabled", on))} />
        </label>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-settings`}
          onClick={() => setOpen((v) => !v)}
          className={`flex min-h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 text-sm font-medium text-white/90 transition-colors hover:border-white/30 hover:bg-white/10 ${FOCUS}`}
        >
          <SlidersHorizontal className="h-4 w-4" weight="bold" />
          Customize fonts, colors and title
          <CaretDown className={`h-3.5 w-3.5 ${open ? "rotate-180" : ""}`} weight="bold" />
        </button>
      </div>
      <div id={`${id}-settings`} hidden={!open} className="pt-3">
        {open && <SubtitleStylePicker style={style} onChange={onChange} savedLooksOnly />}
      </div>
    </section>
  );
}
