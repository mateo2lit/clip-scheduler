"use client";

import type { YouTubeVisibility as Visibility } from "@/lib/uploadDefaults";

const OPTIONS: Array<{ value: Visibility; label: string; who: string }> = [
  { value: "public", label: "Public", who: "Anyone can find and watch it." },
  { value: "unlisted", label: "Unlisted", who: "Only people with the link can watch it." },
  { value: "private", label: "Private", who: "Only you can watch it." },
];

/** Who can see the YouTube video. Starts empty until the person has chosen once. */
export function YouTubeVisibility({ value, onChange }: { value: Visibility | ""; onChange: (value: Visibility) => void }) {
  const chosen = OPTIONS.find((o) => o.value === value);
  return (
    <fieldset id="yt-visibility" className="mt-4 min-w-0">
      <legend className="text-sm font-medium text-white">Who can see this on YouTube?</legend>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {OPTIONS.map((option) => (
          <label key={option.value} className="relative cursor-pointer">
            <input
              type="radio"
              name="yt-visibility"
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              required
              aria-describedby="yt-visibility-hint"
              className="peer sr-only"
            />
            <span className="flex h-11 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-sm font-medium text-white/80 transition-colors hover:border-blue-300/40 peer-checked:border-blue-400/50 peer-checked:bg-blue-400/20 peer-checked:text-blue-200 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-300">
              {option.label}
            </span>
          </label>
        ))}
      </div>
      <p id="yt-visibility-hint" aria-live="polite" className="mt-2 text-[13px] text-white/65">
        {chosen ? chosen.who : "Pick one. We'll remember it for next time."}
      </p>
    </fieldset>
  );
}
