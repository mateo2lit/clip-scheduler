"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { agendaDays } from "@/lib/calendarRange";
import { PostGroup, isSameDay } from "../types";
import { PostCard } from "./PostCard";

type Props = {
  view: "month" | "week";
  viewDate: Date;
  groups: PostGroup[];
  supabaseUrl: string;
  /** This month's posts have not arrived (yet). */
  pending: boolean;
  /** The last load failed; the page already says so. */
  failed: boolean;
  onCardClick: (group: PostGroup, rect: DOMRect) => void;
};

function dayLabel(date: Date, today: Date): string {
  const long = date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
  return isSameDay(date, today) ? `Today, ${long}` : long;
}

/** The phone calendar: a list of the days that have posts. */
export function AgendaView({ view, viewDate, groups, supabaseUrl, pending, failed, onCardClick }: Props) {
  const today = new Date();
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const days = agendaDays(groups, view, viewDate);
  const upcoming = days.findIndex(d => d.date >= startOfToday);
  const hasDays = days.length > 0;

  // Open at today (or the next day with posts); earlier days are above it.
  const upcomingRef = useRef<HTMLElement>(null);
  useEffect(() => {
    upcomingRef.current?.scrollIntoView({ block: "start" });
  }, [viewDate, view, hasDays]);

  if (!hasDays && pending) {
    return <p className="flex h-64 items-center justify-center text-sm text-white/60">{failed ? "" : "Loading…"}</p>;
  }
  if (!hasDays) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 text-center">
        <p className="font-semibold text-white">No posts this {view}</p>
        <p className="mt-1.5 text-sm text-white/60">Scheduled and published posts show up here.</p>
        <Link href="/uploads" className="mt-5 flex min-h-[44px] items-center rounded-full border border-white/10 bg-white/[0.04] px-5 text-sm font-medium text-white/80">
          New upload
        </Link>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto overscroll-contain pb-6 [color-scheme:dark]">
      {days.map((day, i) => (
        <section key={day.date.toISOString()} ref={i === upcoming ? upcomingRef : undefined}>
          <h2 className={`sticky top-0 z-10 bg-[#050505] py-2.5 text-xs font-semibold ${isSameDay(day.date, today) ? "text-blue-400" : "text-white/60"}`}>
            {dayLabel(day.date, today)}
          </h2>
          <div className="space-y-2 pb-2">
            {day.items.map(group => (
              <PostCard key={group.groupId} group={group} variant="agenda" supabaseUrl={supabaseUrl} onClick={onCardClick} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
