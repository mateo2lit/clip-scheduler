// Which posts the calendar loads: the visible month or week plus a week either side, in local time.

const MARGIN_DAYS = 7;

/**
 * [from, to) as ISO strings for the scheduled_for filter. Month view: the 1st of the month to the
 * 1st of the next, each widened by a week (covering the neighbouring days the grid shows). Week
 * view: the Monday-to-Monday week holding `viewDate`, each side widened by a week.
 */
export function calendarFetchRange(view: "month" | "week", viewDate: Date): { from: string; to: string } {
  let start: Date;
  let end: Date;
  if (view === "month") {
    start = new Date(viewDate.getFullYear(), viewDate.getMonth(), 1);
    end = new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 1);
  } else {
    start = new Date(viewDate.getFullYear(), viewDate.getMonth(), viewDate.getDate() - ((viewDate.getDay() + 6) % 7));
    end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
  }
  const from = new Date(start.getFullYear(), start.getMonth(), start.getDate() - MARGIN_DAYS);
  const to = new Date(end.getFullYear(), end.getMonth(), end.getDate() + MARGIN_DAYS);
  return { from: from.toISOString(), to: to.toISOString() };
}
