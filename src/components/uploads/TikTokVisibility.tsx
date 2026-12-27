"use client";

const AUDIENCES: Record<string, string> = {
  PUBLIC_TO_EVERYONE: "Everyone",
  MUTUAL_FOLLOW_FRIENDS: "Friends",
  FOLLOWER_OF_CREATOR: "Followers",
  SELF_ONLY: "Private",
};

export function TikTokVisibility({ options, value, onChange, branded, loading }: {
  options: string[];
  value: string;
  onChange: (value: string) => void;
  branded: boolean;
  loading: boolean;
}) {
  return (
    <div className="mt-4 space-y-2">
      <label htmlFor="tt-visibility" className="block text-sm font-medium text-white">Who can watch this on TikTok?</label>
      <select
        id="tt-visibility"
        required
        disabled={loading || !options.length}
        value={options.includes(value) ? value : ""}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={branded ? "tt-branded-hint" : undefined}
        className="min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white focus:outline-2 focus:outline-offset-2 focus:outline-blue-300 disabled:text-white/60"
      >
        <option value="" className="bg-neutral-900">{loading ? "Checking TikTok settings..." : "Choose an option"}</option>
        {options.map((opt) => {
          const unavailable = branded && opt === "SELF_ONLY";
          return (
            <option
              key={opt}
              value={opt}
              disabled={unavailable}
              title={unavailable ? "Branded content visibility cannot be set to private" : undefined}
              className="bg-neutral-900 disabled:text-white/60"
            >
              {unavailable ? "Private — unavailable for branded content" : AUDIENCES[opt] ?? opt}
            </option>
          );
        })}
      </select>
      {branded && <p id="tt-branded-hint" className="text-[13px] text-amber-200">Branded content cannot be set to &quot;Private&quot;</p>}
    </div>
  );
}
