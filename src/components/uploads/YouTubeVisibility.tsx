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
    <div>
      <label htmlFor="yt-visibility" className="mb-1.5 block text-xs text-white/60">Who can see it</label>
      <select
        id="yt-visibility"
        required
        value={value}
        aria-describedby="yt-visibility-hint"
        onChange={(e) => onChange(e.target.value as Visibility)}
        className={`w-full rounded-lg border bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-white/40 ${chosen ? "border-white/10" : "border-amber-400/60"}`}
      >
        {!chosen && <option value="" disabled className="bg-neutral-900">Choose one</option>}
        {OPTIONS.map((o) => <option key={o.value} value={o.value} className="bg-neutral-900">{o.label}</option>)}
      </select>
      <p id="yt-visibility-hint" className={`mt-1.5 text-xs ${chosen ? "text-white/60" : "text-amber-300"}`}>
        {chosen ? chosen.who : "Pick one. We'll remember it for next time."}
      </p>
    </div>
  );
}
