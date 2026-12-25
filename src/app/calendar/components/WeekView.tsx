// src/app/calendar/components/WeekView.tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { PostGroup, isSameDay } from "../types";
import { TimeSlot } from "./TimeSlot";

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const HOUR_HEIGHT = 30; // matches h-[30px] in TimeSlot
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function formatHour(h: number): string {
  if (h === 0) return "12 AM";
  if (h < 12) return `${h} AM`;
  if (h === 12) return "12 PM";
  return `${h - 12} PM`;
}

function getWeekDays(viewDate: Date): Date[] {
  const day = viewDate.getDay();
  const mon = new Date(viewDate);
  mon.setDate(viewDate.getDate() - ((day + 6) % 7)); // Monday
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(mon);
    d.setDate(mon.getDate() + i);
    return d;
  });
}

type Props = {
  viewDate: Date;
  groups: PostGroup[];
  supabaseUrl: string;
  onCardClick: (group: PostGroup, rect: DOMRect) => void;
  onOverflow: (groups: PostGroup[], rect: DOMRect) => void;
};

export function WeekView({ viewDate, groups, supabaseUrl, onCardClick, onOverflow }: Props) {
  const today = new Date();
  const days = getWeekDays(viewDate);
  const [currentHour, setCurrentHour] = useState(new Date().getHours());
  const [currentMinute, setCurrentMinute] = useState(new Date().getMinutes());
  const scrollRef = useRef<HTMLDivElement>(null);

  // On short windows, open at the hour before now (this week) or at 8 AM instead of midnight.
  useEffect(() => {
    const showsToday = getWeekDays(viewDate).some(d => isSameDay(d, new Date()));
    const hour = showsToday ? Math.max(0, new Date().getHours() - 1) : 8;
    if (scrollRef.current) scrollRef.current.scrollTop = hour * HOUR_HEIGHT;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the view opens
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentHour(new Date().getHours());
      setCurrentMinute(new Date().getMinutes());
    }, 60_000);
    return () => clearInterval(interval);
  }, []);


  return (
    <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] overflow-hidden h-full">
      <div ref={scrollRef} className="overflow-x-hidden overflow-y-auto h-full [color-scheme:dark]">
        {/* Header row — sticky inside scroll container */}
        <div className="grid sticky top-0 z-10 bg-[#0a0a0a] border-b border-white/[0.06]" style={{ gridTemplateColumns: "56px repeat(7, 1fr)" }}>
          <div className="border-r border-white/[0.04]" /> {/* time gutter */}
          {days.map((day, i) => {
            const isToday = isSameDay(day, today);
            const isPast = day < today && !isToday;
            return (
              <div key={i} className={`py-3 text-center border-r border-white/[0.04] last:border-r-0 ${isPast ? "opacity-50" : ""}`}>
                <p className="text-[10px] text-white/40 uppercase tracking-wider">{DAY_NAMES[day.getDay()]}</p>
                <p className={`text-lg font-semibold mt-0.5 ${isToday ? "text-blue-400" : "text-white/80"}`}>{day.getDate()}</p>
              </div>
            );
          })}
        </div>

        {/* Time grid */}
        {HOURS.map(hour => {
          return (
            <div key={hour} style={{ gridTemplateColumns: "56px repeat(7, 1fr)" }} className="grid relative">
              {/* Hour label */}
              <div className="border-r border-white/[0.04] flex items-center justify-end pr-2">
                <span className="text-[8px] text-white/20 tabular-nums">{formatHour(hour)}</span>
              </div>

              {/* Day columns */}
              {days.map((day, i) => {
                const isToday = isSameDay(day, today);
                const isPastCol = day < today && !isToday;
                const isPastHour = isToday && hour < currentHour;

                return (
                  <div key={i} className={`relative border-r border-white/[0.04] last:border-r-0 min-w-0 overflow-hidden ${isPastCol ? "opacity-40" : ""} ${isToday ? "bg-blue-500/[0.03]" : ""}`}>
                    <TimeSlot
                      date={day}
                      hour={hour}
                      groups={groups}
                      supabaseUrl={supabaseUrl}
                      onCardClick={onCardClick}
                      onOverflow={onOverflow}
                      isPast={isPastHour}
                    />
                    {/* Current time indicator */}
                    {isToday && hour === currentHour && (
                      <div
                        className="absolute left-0 right-0 pointer-events-none z-10"
                        style={{ top: `${(currentMinute / 60) * HOUR_HEIGHT}px` }}
                      >
                        <div className="w-2 h-2 rounded-full bg-red-500 -ml-1 -mt-1 absolute" />
                        <div className="h-px bg-red-500 w-full" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div> {/* end scrollable */}
    </div>
  );
}
