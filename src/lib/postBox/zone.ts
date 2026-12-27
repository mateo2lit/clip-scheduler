// Clock times in the person's own time zone. The box may run in a page whose own zone is not theirs,
// so the zone is always named. Import-free.

/** The zone's wall clock at an instant, as "2026-12-28T17:00". */
export function wallTime(ms: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(new Date(ms));
  const p = (type: string) => parts.find((x) => x.type === type)?.value ?? "00";
  return `${p("year")}-${p("month")}-${p("day")}T${p("hour")}:${p("minute")}`;
}

/** The instant a wall clock time names in the zone; null for something that is no time. A time skipped by the clock change moves on by the hour skipped. */
export function instantOf(local: string, timeZone: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const asUtc = Date.parse(`${local}:00Z`);
  if (Number.isNaN(asUtc)) return null;
  const offsetAt = (ms: number) => Date.parse(`${wallTime(ms, timeZone)}:00Z`) - Math.floor(ms / 60_000) * 60_000;
  const first = asUtc - offsetAt(asUtc);
  const second = asUtc - offsetAt(first);
  // Around a clock change the two guesses can disagree; the one that reads back as asked is right.
  if (wallTime(second, timeZone) === local) return second;
  return wallTime(first, timeZone) === local ? first : Math.max(first, second);
}

/** A zone's name for people: "Central Time (America/Chicago)", or just the id when the browser has no name for it. */
export function zoneName(timeZone: string, locale?: string): string {
  try {
    const long = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "longGeneric" } as Intl.DateTimeFormatOptions)
      .formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value;
    return long && long !== timeZone && !/^GMT/.test(long) ? `${long} (${timeZone})` : timeZone;
  } catch {
    return timeZone;
  }
}

/** The first of `candidates` the browser knows, else UTC. */
export function knownZone(...candidates: Array<string | undefined | null>): string {
  for (const zone of candidates) {
    if (!zone) continue;
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone });
      return zone;
    } catch {
      // Not a zone this browser knows.
    }
  }
  return "UTC";
}
