"use client";

import { useMemo } from "react";
import { bestTimes, HOURS_PER_SLOT, MIN_PER_SLOT, MIN_POSTS, SLOTS_PER_DAY } from "@/lib/bestTimes";

type Metric = {
  videoId: string;
  platform: string;
  title: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares?: number;
  postedAt: string;
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SLOTS = Array.from({ length: SLOTS_PER_DAY }, (_, i) => i);

function getHourLabel(h: number): string {
  if (h === 0 || h === 24) return "12a";
  if (h < 12) return `${h}a`;
  if (h === 12) return "12p";
  return `${h - 12}p`;
}

function interpolateColor(value: number, max: number): string {
  if (max === 0 || value === 0) return "rgba(255,255,255,0.02)";
  const t = Math.min(value / max, 1);

  // From dark transparent to vibrant purple
  const r = Math.round(59 + t * (139 - 59));
  const g = Math.round(130 + t * (92 - 130));
  const b = Math.round(246 + t * (246 - 246));
  const a = 0.1 + t * 0.7;

  return `rgba(${r},${g},${b},${a})`;
}

const slotLabel = (slot: number) =>
  `${getHourLabel(slot * HOURS_PER_SLOT)}-${getHourLabel((slot + 1) * HOURS_PER_SLOT)}`;

export default function BestTimeHeatmap({ metrics }: { metrics: Metric[] }) {
  const { slots, settledPosts, enough, maxScore } = useMemo(() => {
    const result = bestTimes(metrics, Date.now());
    return { ...result, maxScore: Math.max(0, ...result.slots.flat().map((s) => s.score ?? 0)) };
  }, [metrics]);

  return (
    <div className="rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)] p-6">
      <div className="flex items-center justify-between mb-5">
        <h3 className="text-sm font-semibold text-white/70 uppercase tracking-wider">
          Best Time to Post
        </h3>
        {enough && (
          <div className="flex items-center gap-2 text-[10px] text-white/60">
            <span>Low</span>
            <div className="flex gap-0.5">
              {[0.1, 0.3, 0.5, 0.7, 0.9].map((t) => (
                <span
                  key={t}
                  className="w-3 h-3 rounded-sm"
                  style={{ background: interpolateColor(t, 1) }}
                />
              ))}
            </div>
            <span>High</span>
          </div>
        )}
      </div>

      {!enough ? (
        <div className="py-10 text-center">
          <p className="text-white/60 text-sm">Not enough posts yet to recommend a time.</p>
          <p className="mt-1.5 text-xs text-white/60">
            {settledPosts < MIN_POSTS
              ? `${settledPosts} of ${MIN_POSTS} posts in this view are at least 2 days old. Try a longer range.`
              : `No time of the week has ${MIN_PER_SLOT} posts yet. Try a longer range.`}
          </p>
        </div>
      ) : (
        <div>
          {/* Time labels */}
          <div className="flex ml-10 gap-[2px]">
            {SLOTS.map((s) => (
              <div key={s} className="flex-1 text-[10px] text-white/60 text-center">
                {slotLabel(s)}
              </div>
            ))}
          </div>

          {/* Grid rows */}
          <div className="space-y-1 mt-1">
            {DAYS.map((day, dayIdx) => (
              <div key={day} className="flex items-center gap-2">
                <span className="w-8 text-[11px] text-white/60 text-right font-medium shrink-0">
                  {day}
                </span>
                <div className="flex-1 flex gap-[2px]">
                  {SLOTS.map((s) => {
                    const { posts, score } = slots[dayIdx][s];
                    const detail =
                      posts === 0
                        ? "No posts"
                        : score === null
                          ? `${posts} ${posts === 1 ? "post" : "posts"}, too few to judge`
                          : `${posts} posts, ${score.toFixed(1)}x your usual`;
                    return (
                      <div
                        key={s}
                        role="img"
                        aria-label={`${day} ${slotLabel(s)}: ${detail}`}
                        className="flex-1 h-6 rounded-[3px] transition-colors relative group cursor-default"
                        style={{
                          background:
                            score !== null
                              ? interpolateColor(score, maxScore)
                              : posts > 0
                                ? "rgba(255,255,255,0.08)"
                                : "rgba(255,255,255,0.02)",
                        }}
                      >
                        <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:block z-20">
                          <div className="rounded-lg border border-white/10 bg-[#0a0a0a]/95 backdrop-blur-sm px-3 py-2 shadow-xl whitespace-nowrap">
                            <p className="text-[10px] text-white/60">
                              {day} {slotLabel(s)}
                            </p>
                            <p className="text-xs font-semibold text-white tabular-nums">{detail}</p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] text-white/60">
            Compared with the usual result on each platform. Grey times have fewer than {MIN_PER_SLOT} posts.
          </p>
        </div>
      )}
    </div>
  );
}
