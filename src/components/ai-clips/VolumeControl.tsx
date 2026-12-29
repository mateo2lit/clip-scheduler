"use client";

import { SpeakerHigh, SpeakerLow, SpeakerSlash } from "@phosphor-icons/react/dist/ssr";
import { DEFAULT_PREVIEW_VOLUME, type PreviewVolume } from "@/app/ai-clips/previewVolume";

/** One volume for every clip player on the page. */
export function VolumeControl({ volume, onChange }: { volume: PreviewVolume; onChange: (v: PreviewVolume) => void }) {
  const silent = volume.muted || volume.level === 0;
  const Icon = silent ? SpeakerSlash : volume.level < 50 ? SpeakerLow : SpeakerHigh;
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => onChange(silent
          ? { level: volume.level || DEFAULT_PREVIEW_VOLUME.level, muted: false }
          : { ...volume, muted: true })}
        aria-label={silent ? "Unmute clips" : "Mute clips"}
        className="flex h-9 w-9 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white transition-colors"
      >
        <Icon className="h-5 w-5" weight="fill" />
      </button>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={volume.muted ? 0 : volume.level}
        onChange={(e) => onChange({ level: Number(e.target.value), muted: false })}
        aria-label="Clip volume"
        className="w-20 sm:w-28 accent-violet-400"
      />
      <span className="w-9 text-right text-xs tabular-nums text-white/60">{volume.muted ? 0 : volume.level}%</span>
    </div>
  );
}
