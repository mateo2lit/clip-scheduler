// When a post goes out: {"type":"now"} or an ISO time with an offset, at most 60 s in the
// past (clock skew) and at most a year ahead.
import { validationError } from "./parse";
import { OFFSET_MESSAGE } from "./schemas";

export const PAST_TOLERANCE_MS = 60_000;
export const MAX_AHEAD_DAYS = 365;

export type ScheduleInput = { type: "now" } | { type: "at"; at: string };

/** Checks a requested publish time; throws validation_failed at `path`. */
export function checkScheduledFor(iso: string, nowMs: number, path: string): Date {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) throw validationError(path, OFFSET_MESSAGE);
  if (t < nowMs - PAST_TOLERANCE_MS) {
    throw validationError(path, `${iso} is in the past. Use {"type":"now"} to post as soon as it is approved, or pick a future time.`);
  }
  if (t > nowMs + MAX_AHEAD_DAYS * 86_400_000) {
    throw validationError(path, `${iso} is more than a year ahead; pick a time within ${MAX_AHEAD_DAYS} days.`);
  }
  return new Date(t);
}

/** The time a new post is scheduled for: now, or the checked `at` time. */
export function resolveScheduleTime(schedule: ScheduleInput, nowMs: number): Date {
  return schedule.type === "now" ? new Date(nowMs) : checkScheduledFor(schedule.at, nowMs, "schedule.at");
}
