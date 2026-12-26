/** What the screen after a first post says. Decided here so it can be unit-tested. */
import { getPostUrl } from "@/lib/postLinks";
import { humanizePostError } from "@/lib/postErrorMessages";
import { whenLabel } from "@/lib/dashboardSummary";

export type ResultRow = {
  id: string;
  title: string | null;
  provider: string | null;
  status: string;
  scheduled_for: string;
  platform_post_id: string | null;
  last_error: string | null;
  privacy_status: string | null;
  youtube_settings?: { is_short?: boolean } | null;
};

/** The columns behind a ResultRow. All of them are already read by the Scheduled and Posted pages. */
export const RESULT_COLUMNS =
  "id, title, provider, status, scheduled_for, platform_post_id, last_error, privacy_status, youtube_settings";

export type ResultState = "live" | "only_you" | "processing" | "scheduled" | "failed" | "unknown";

const MINUTE = 60_000;
/** The worker looks for due posts every minute, so one this close is as good as started. */
const DUE_SOON_MS = 2 * MINUTE;

/**
 * "posted" is only ever set once the platform has confirmed the post, so nothing else counts as live.
 * A post its owner set to private is there, but calling it live would be wrong.
 */
export function resultState(row: ResultRow, now: number): ResultState {
  switch (row.status) {
    case "posted":
      return (row.provider === "youtube" && row.privacy_status === "private") ||
        (row.provider === "tiktok" && row.privacy_status === "SELF_ONLY") ? "only_you" : "live";
    case "failed":
      return "failed";
    case "posting":
    case "ig_processing":
      return "processing";
    case "scheduled":
      return Date.parse(row.scheduled_for) - now > DUE_SOON_MS ? "scheduled" : "processing";
    default:
      return "unknown";
  }
}

export type ResultLine = { id: string; provider: string; state: ResultState; text: string; url: string | null };

export function resultLine(row: ResultRow, now: number): ResultLine {
  const provider = (row.provider ?? "").toLowerCase();
  const state = resultState(row, now);
  const url = state === "live" || state === "only_you"
    ? getPostUrl(provider, row.platform_post_id, { youtubeIsShort: row.youtube_settings?.is_short === true })
    : null;
  const text =
    state === "live" ? (provider === "youtube" && row.privacy_status === "unlisted" ? "Live. Only people with the link can watch it." : "Live")
    : state === "only_you" ? "Posted. Only you can see it, because you chose that."
    : state === "failed" ? humanizePostError(row.provider, row.last_error)
    : state === "scheduled" ? whenLabel(row.scheduled_for, new Date(now))
    : state === "processing" ? "Processing"
    : "Open Posts to see where this one is.";
  return { id: row.id, provider, state, text, url };
}

export function resultHeading(states: ResultState[]): { title: string; detail: string } {
  const has = (s: ResultState) => states.includes(s);
  const every = (...s: ResultState[]) => states.length > 0 && states.every((x) => s.includes(x));
  if (every("live")) return { title: "It's live", detail: "Your first post is out. Nice work." };
  if (every("only_you")) return { title: "It's posted", detail: "Only you can see it, because you chose that." };
  if (every("live", "only_you")) return { title: "It's live", detail: "Part of it is only visible to you, because you chose that." };
  if (every("failed")) return { title: "Your post didn't go through", detail: "Here's why. You can try again below." };
  if (has("processing")) {
    return {
      title: has("live") ? "Some of your post is live" : "Publishing your post",
      detail: "This can take a few minutes. You can leave this page. It carries on by itself.",
    };
  }
  if (has("failed")) return { title: "Part of your post didn't go through", detail: "Here's why. You can try that part again below." };
  if (every("scheduled")) return { title: "Your post is scheduled", detail: "It goes out by itself at the time you picked." };
  return { title: "Your post is saved", detail: "Open Posts to see where it is." };
}

/** After this long the page stops asking by itself. */
export const STOP_ASKING_MS = 30 * MINUTE;

/**
 * How long to wait before asking again, or null to stop: everything has finished, it isn't due for a
 * while, or it has been `asked` for half an hour.
 */
export function nextCheckMs(rows: ResultRow[], askingSince: number, now: number): number | null {
  const states = rows.map((r) => resultState(r, now));
  const asked = now - askingSince;
  if (asked >= STOP_ASKING_MS) return null;
  if (states.includes("processing")) return asked < 2 * MINUTE ? 5_000 : asked < 10 * MINUTE ? 15_000 : MINUTE;
  const dueSoon = rows.some((r, i) => states[i] === "scheduled" && Date.parse(r.scheduled_for) - now < STOP_ASKING_MS);
  return dueSoon ? MINUTE : null;
}
