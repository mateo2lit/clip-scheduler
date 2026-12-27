/** Day names for past posts. Import-free so it can be unit-tested. */

/** Calendar days from `from` to `to` in the viewer's time zone. A day counts once, also when the clocks change. */
export function calendarDaysBetween(from: Date, to: Date): number {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.round((day(to) - day(from)) / 86_400_000);
}

/** "Today", "Yesterday", "3 days ago", then the date. */
export function postedDayLabel(iso: string | null, now: Date): string {
  if (!iso) return "Unknown";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const days = calendarDaysBetween(at, now);
  if (days <= 0) return "Today"; // a device clock running slightly behind must not show a minus
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return at.toLocaleDateString(undefined, { month: "short", day: "numeric", year: days > 365 ? "numeric" : undefined });
}
