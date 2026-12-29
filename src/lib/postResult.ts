/** What the screen after a first post says. Decided here so it can be unit-tested. */
import { getPostUrl } from "@/lib/postLinks";
import { DAILY_LIMIT_MOVED_MESSAGE, processingTimedOut } from "@/lib/postingRules";
import { resultFailure } from "@/lib/postErrorMessages";
import { whenLabel } from "@/lib/dashboardSummary";

export type ResultRow = {
  id: string;
  group_id: string | null;
  title: string | null;
  provider: string | null;
  status: string;
  scheduled_for: string;
  platform_post_id: string | null;
  last_error: string | null;
  privacy_status: string | null;
  platform_account_id: string | null;
  upload_id: string | null;
  thumbnail_path: string | null;
  posted_at: string | null;
  ig_container_created_at: string | null;
  youtube_settings?: { is_short?: boolean } | null;
};

/** The columns behind a ResultRow. Also used by Scheduled, Posted and the worker. */
export const RESULT_COLUMNS =
  "id, group_id, title, provider, status, scheduled_for, platform_post_id, last_error, privacy_status, youtube_settings, platform_account_id, upload_id, thumbnail_path, posted_at, ig_container_created_at";

export type ResultState = "live" | "unconfirmed" | "only_you" | "processing" | "scheduled" | "approval" | "failed" | "unknown";

const MINUTE = 60_000;
/** The worker looks for due posts every minute, so one this close is as good as started. */
const DUE_SOON_MS = 2 * MINUTE;

export function resultState(row: ResultRow, now: number): ResultState {
  switch (row.status) {
    case "posted":
      // The worker can save a slow YouTube upload without a processing confirmation.
      if (row.provider === "youtube" && (!row.platform_post_id || !row.posted_at ||
        (!!row.ig_container_created_at && processingTimedOut("youtube", row.ig_container_created_at, Date.parse(row.posted_at))))) {
        return "unconfirmed";
      }
      return (row.provider === "youtube" && row.privacy_status === "private") ||
        (row.provider === "tiktok" && row.privacy_status === "SELF_ONLY") ? "only_you" : "live";
    case "failed":
      return "failed";
    case "posting":
    case "ig_processing":
      return "processing";
    case "scheduled":
      return Date.parse(row.scheduled_for) - now > DUE_SOON_MS ? "scheduled" : "processing";
    // A post an AI app prepared, also after a retry: nothing goes out before a person approves it.
    case "pending_approval":
      return "approval";
    default:
      return "unknown";
  }
}

function movedTo(iso: string, now: number) {
  return whenLabel(iso, new Date(now))
    .replace(/^(Today|Tomorrow)/, (day) => day.toLowerCase())
    .replace(/, ([^,]+)$/, " at $1");
}

export function resultLine(row: ResultRow, now: number) {
  const provider = (row.provider ?? "").toLowerCase();
  const state = resultState(row, now);
  const url = state === "live" || state === "only_you" || state === "unconfirmed"
    ? getPostUrl(provider, row.platform_post_id, { youtubeIsShort: row.youtube_settings?.is_short === true })
    : null;
  const failure = state === "failed" ? resultFailure(provider, row.last_error, row.upload_id === null) : null;
  const moved = row.status === "scheduled" && row.last_error === DAILY_LIMIT_MOVED_MESSAGE;
  const text =
    moved ? `YouTube's daily upload limit was reached, so ClipDash moved this post to ${movedTo(row.scheduled_for, now)}.`
    : state === "live" ? (provider === "youtube" && row.privacy_status === "unlisted" ? "Only people with the link can watch it." : "Live")
    : state === "unconfirmed" ? "Uploaded to YouTube. We couldn't confirm that processing finished."
    : state === "only_you" ? "Posted. Only you can see it."
    : failure ? failure.text
    : state === "scheduled" ? whenLabel(row.scheduled_for, new Date(now))
    : state === "processing" ? "Publishing"
    : state === "approval" ? "Waiting for approval. Review it under Scheduled posts."
    : "Check Scheduled posts for an update.";
  return { id: row.id, provider, state, text, url, action: failure?.action ?? null, dailyLimit: !!failure?.dailyLimit, moved };
}

export function canCelebrate(rows: ResultRow[], now: number) {
  return rows.length > 0 && rows.every((row) => {
    if (resultState(row, now) !== "live") return false;
    if (row.provider === "youtube") return row.privacy_status === "public";
    if (row.provider === "tiktok") return row.privacy_status === "PUBLIC_TO_EVERYONE";
    return true;
  });
}

export function resultHeading(states: ResultState[], celebrate: boolean, moved: boolean) {
  const has = (s: ResultState) => states.includes(s);
  const every = (...s: ResultState[]) => states.length > 0 && states.every((x) => s.includes(x));
  if (celebrate) return { title: "Your first post is live", detail: "" };
  if (every("live", "only_you")) return { title: "It's posted", detail: "" };
  if (every("failed")) return { title: "Your post didn't go through", detail: "" };
  if (moved && every("processing", "scheduled")) return { title: "Your post was rescheduled", detail: "" };
  if (has("processing")) {
    return {
      title: has("live") ? "Some of your post is live" : "Publishing your post",
      detail: "This can take a few minutes. You can close this page.",
    };
  }
  if (has("failed")) return { title: "Part of your post didn't go through", detail: "" };
  if (every("approval")) return { title: "Your post is waiting for approval", detail: "" };
  if (every("scheduled")) return { title: "Your post is scheduled", detail: "" };
  if (has("unconfirmed")) return { title: "Waiting for confirmation", detail: "Check YouTube for the latest update." };
  if (has("live") || has("only_you")) return { title: "Part of your post is published", detail: "" };
  return { title: "Your post is saved", detail: "" };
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

/** A background tab may have missed its last check, including the one at the time limit. */
export function checkOnReturn(rows: ResultRow[], now: number) {
  return rows.some((row) => ["scheduled", "approval", "processing"].includes(resultState(row, now)));
}
