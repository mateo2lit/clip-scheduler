// Which posts the calendar loads and shows, and where a dragged post lands. All in local time.

const MARGIN_DAYS = 7;

/** The visible month (1st to 1st) or the Monday-to-Monday week holding `viewDate`, as [start, end). */
function visibleRange(view: "month" | "week", viewDate: Date): { start: Date; end: Date } {
  if (view === "month") {
    return {
      start: new Date(viewDate.getFullYear(), viewDate.getMonth(), 1),
      end: new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 1),
    };
  }
  const start = new Date(viewDate.getFullYear(), viewDate.getMonth(), viewDate.getDate() - ((viewDate.getDay() + 6) % 7));
  return { start, end: new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7) };
}

/**
 * [from, to) as ISO strings for the scheduled_for filter: the visible month or week, each side
 * widened by a week (in month view that covers the neighbouring days the grid shows).
 */
export function calendarFetchRange(view: "month" | "week", viewDate: Date): { from: string; to: string } {
  const { start, end } = visibleRange(view, viewDate);
  const from = new Date(start.getFullYear(), start.getMonth(), start.getDate() - MARGIN_DAYS);
  const to = new Date(end.getFullYear(), end.getMonth(), end.getDate() + MARGIN_DAYS);
  return { from: from.toISOString(), to: to.toISOString() };
}

/** The phone list: only the days of the visible month or week that have posts, in time order. */
export function agendaDays<T extends { scheduled_for: string }>(
  items: T[],
  view: "month" | "week",
  viewDate: Date
): { date: Date; items: T[] }[] {
  const { start, end } = visibleRange(view, viewDate);
  const days = new Map<number, { date: Date; items: T[] }>();
  const sorted = [...items].sort((a, b) => Date.parse(a.scheduled_for) - Date.parse(b.scheduled_for));
  for (const item of sorted) {
    const at = new Date(item.scheduled_for);
    if (!(at >= start && at < end)) continue;
    const date = new Date(at.getFullYear(), at.getMonth(), at.getDate());
    const day = days.get(date.getTime());
    if (day) day.items.push(item);
    else days.set(date.getTime(), { date, items: [item] });
  }
  return Array.from(days.values());
}

/**
 * The new time for a post dropped on `overId`: `day-YYYY-MM-DD` keeps the time of day,
 * `slot-YYYYMMDD:HH` moves it to that hour. Null when nothing changes or the target is unknown.
 */
export function dropTime(overId: string, currentIso: string): Date | null {
  const current = new Date(currentIso);
  const day = overId.match(/^day-(\d{4})-(\d{2})-(\d{2})$/);
  if (day) {
    const next = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]), current.getHours(), current.getMinutes(), current.getSeconds());
    return next.toDateString() === current.toDateString() ? null : next;
  }
  const slot = overId.match(/^slot-(\d{4})(\d{2})(\d{2}):(\d{2})$/);
  if (slot) {
    const next = new Date(Number(slot[1]), Number(slot[2]) - 1, Number(slot[3]), Number(slot[4]), 0, 0);
    return next.toDateString() === current.toDateString() && next.getHours() === current.getHours() ? null : next;
  }
  return null;
}

// The server says the same when it refuses.
export { PAST_TIME_MESSAGE } from "@/lib/postingRules";

/** Past, with a minute's leeway: the time pickers have no seconds, so "now" is up to 59 s old. */
export function isPastTime(date: Date, now: number = Date.now()): boolean {
  return date.getTime() < now - 60_000;
}

/** A date as the value of a datetime-local input. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
