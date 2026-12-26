"use client";

import Link from "next/link";
import { PROVIDER_META } from "../types";
import { CaretLeft, CaretRight } from "@phosphor-icons/react/dist/ssr";

const MONTH_NAMES = ["January","February","March","April","May","June","July","August","September","October","November","December"];

type Props = {
  view: "month" | "week";
  onViewChange: (v: "month" | "week") => void;
  viewDate: Date;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  platformFilter: string;
  onPlatformFilter: (p: string) => void;
  activePlatforms: string[];
  postCount: number;
};

function getWeekRange(date: Date): string {
  const day = date.getDay();
  const mon = new Date(date); mon.setDate(date.getDate() - ((day + 6) % 7));
  const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
  const fmt = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${fmt(mon)} – ${fmt(sun)}`;
}

export function CalendarHeader({ view, onViewChange, viewDate, onPrev, onNext, onToday, platformFilter, onPlatformFilter, activePlatforms, postCount }: Props) {
  const label = view === "month"
    ? `${MONTH_NAMES[viewDate.getMonth()]} ${viewDate.getFullYear()}`
    : getWeekRange(viewDate);

  // Finger-sized below md, compact on larger screens.
  const round = "h-10 w-10 md:h-7 md:w-7 rounded-full border border-white/10 bg-white/5 flex items-center justify-center text-white/60 hover:text-white/80 hover:bg-white/10 transition-all shrink-0";
  const pill = "flex h-10 md:h-auto items-center gap-1 shrink-0 rounded-full border px-3.5 md:px-2.5 md:py-0.5 text-xs font-medium transition-colors";
  const on = "border-white/20 bg-white/10 text-white";
  const off = "border-white/[0.08] text-white/60 hover:border-white/15 hover:text-white/80";

  // Phone: title and New upload, then month navigation, then filters. Tablet: filters on a second
  // row. Desktop: one row.
  return (
    <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 px-3 py-2 border-b border-white/[0.06] shrink-0">
      {/* Back + title */}
      <Link href="/dashboard" aria-label="Back to dashboard" className={round}>
        <CaretLeft className="w-3.5 h-3.5" weight="bold" />
      </Link>
      <div className="flex items-center gap-1.5 shrink-0">
        <h1 className="text-base md:text-sm font-semibold">Calendar</h1>
        <span className="text-xs text-white/50">{postCount} scheduled</span>
      </div>

      <div className="hidden lg:block w-px h-4 bg-white/[0.08] mx-1 shrink-0" />

      {/* View toggle (phones always get the list) */}
      <div className="hidden md:flex items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.03] p-0.5 shrink-0">
        {(["month", "week"] as const).map(v => (
          <button key={v} onClick={() => onViewChange(v)} aria-pressed={view === v} className={`px-3 py-1 rounded-full text-xs font-medium transition-all capitalize ${view === v ? "bg-white/10 text-white" : "text-white/50 hover:text-white/70"}`}>{v}</button>
        ))}
      </div>

      {/* Nav */}
      <div className="order-2 basis-full md:order-none md:basis-auto flex items-center gap-1 shrink-0">
        <button onClick={onPrev} aria-label={view === "month" ? "Previous month" : "Previous week"} className={round}>
          <CaretLeft className="w-3.5 h-3.5 md:w-3 md:h-3" weight="bold" />
        </button>
        <button onClick={onToday} className="h-10 md:h-auto rounded-full border border-white/10 bg-white/5 px-4 md:px-2.5 md:py-1 text-xs text-white/60 hover:bg-white/10 transition-colors">Today</button>
        <button onClick={onNext} aria-label={view === "month" ? "Next month" : "Next week"} className={round}>
          <CaretRight className="w-3.5 h-3.5 md:w-3 md:h-3" weight="bold" />
        </button>
        <span aria-live="polite" className="flex-1 md:flex-none text-right md:text-center text-base md:text-sm font-semibold md:min-w-[150px] tabular-nums">{label}</span>
      </div>

      <div className="hidden lg:block w-px h-4 bg-white/[0.08] mx-1 shrink-0" />

      {/* Platform filters — scrollable row */}
      <div className="order-3 basis-full lg:order-none lg:basis-0 lg:flex-1 flex items-center gap-1.5 overflow-x-auto min-w-0 scrollbar-none">
        <button onClick={() => onPlatformFilter("all")} aria-pressed={platformFilter === "all"} className={`${pill} ${platformFilter === "all" ? on : off}`}>
          All
        </button>
        {activePlatforms.map(key => (
          <button
            key={key}
            onClick={() => onPlatformFilter(key === platformFilter ? "all" : key)}
            aria-pressed={platformFilter === key}
            className={`${pill} ${platformFilter === key ? on : off}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${PROVIDER_META[key]?.dotClass ?? "bg-white/30"}`} />
            {PROVIDER_META[key]?.label ?? key}
          </button>
        ))}
      </div>

      {/* New upload */}
      <Link href="/uploads" className="order-1 md:order-none ml-auto lg:ml-0 flex h-10 md:h-auto items-center rounded-full bg-white px-4 md:py-1.5 text-xs font-semibold text-black hover:bg-white/90 transition-colors shrink-0">
        + New upload
      </Link>
    </div>
  );
}
