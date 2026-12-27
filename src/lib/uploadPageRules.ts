// Small decisions the upload page makes, kept here so they can be tested without the page.

/** A vertical conversion or overlay burn still unfinished after this long is given up on. */
export const JOB_POLL_CEILING_MS = 15 * 60_000;

/** Shown in the existing failure state when a job is given up on. */
export const JOB_TOO_LONG_MESSAGE = "This took too long. Please try again.";

/** When polling for `jobId` began: kept while the same job is polled, restarted for a new one. */
export function pollStartFor(prev: { jobId: string; startedAt: number } | null, jobId: string, now: number) {
  return prev && prev.jobId === jobId ? prev : { jobId, startedAt: now };
}

/** True once a job polled since `startedAt` has gone past the ceiling. */
export function jobPollTimedOut(startedAt: number, now: number, ceilingMs: number = JOB_POLL_CEILING_MS): boolean {
  return now - startedAt >= ceilingMs;
}

/**
 * Whether the draft being edited may be deleted after scheduling its replacement rows: only when
 * every new row was created. On a partial failure the draft (with every platform's settings) stays.
 */
export function mayDeleteEditedDraft(rowsAttempted: number, rowsFailed: number): boolean {
  return rowsAttempted > 0 && rowsFailed === 0;
}

// ── Which rows to create ─────────────────────────────────────────────────────

/** One scheduled post to create: a platform and the account it goes to (null = none connected). */
export type PostTarget = { platform: string; accountId: string | null };

export function targetKey(platform: string, accountId: string | null | undefined): string {
  return `${platform}:${accountId ?? ""}`;
}

/** Each value once, in the order first seen, without blanks. */
export function uniqueValues(values: Array<string | null | undefined>): string[] {
  return Array.from(new Set(values.filter((v): v is string => Boolean(v))));
}

/** One target per (platform, account), whatever repeats the selection holds. */
export function postTargets(platforms: string[], accountsFor: (platform: string) => string[]): PostTarget[] {
  return uniqueValues(platforms).flatMap((platform): PostTarget[] => {
    const ids = uniqueValues(accountsFor(platform));
    return ids.length > 0 ? ids.map((accountId) => ({ platform, accountId })) : [{ platform, accountId: null }];
  });
}

export const CONNECTION_LOST_MESSAGE = "The connection dropped before this one was confirmed.";

/**
 * Creates the targets that aren't in `done` yet, one after another. `send` resolves to an error
 * message, or null once the row exists. A row that was created is added to `done`, so calling
 * this again with the same `done` retries only the rest. `connectionLost` means at least one
 * request got no answer, so its row may or may not exist.
 */
export async function createMissingPosts(
  targets: PostTarget[],
  done: Set<string>,
  send: (target: PostTarget) => Promise<string | null>
): Promise<{ failures: Array<{ target: PostTarget; error: string }>; connectionLost: boolean }> {
  const failures: Array<{ target: PostTarget; error: string }> = [];
  let connectionLost = false;
  for (const target of targets) {
    const key = targetKey(target.platform, target.accountId);
    if (done.has(key)) continue;
    let error: string | null;
    try {
      error = await send(target);
    } catch {
      error = CONNECTION_LOST_MESSAGE;
      connectionLost = true;
    }
    if (error === null) done.add(key);
    else failures.push({ target, error });
  }
  return { failures, connectionLost };
}

/** What stays selected after a partial failure: only the platforms and accounts that failed. */
export function selectionAfterFailure(failed: PostTarget[]): { platforms: string[]; accountIds: Record<string, string[]> } {
  const accountIds: Record<string, string[]> = {};
  for (const { platform, accountId } of failed) {
    if (accountId) accountIds[platform] = [...(accountIds[platform] ?? []), accountId];
  }
  return { platforms: uniqueValues(failed.map((t) => t.platform)), accountIds };
}

// ── Which file to post ───────────────────────────────────────────────────────

/** The video later steps build on: the 9:16 conversion when there is one, otherwise the upload. */
export function workingUploadId(v: { uploadId: string | null; verticalEnabled: boolean; verticalUploadId: string | null }): string | null {
  return (v.verticalEnabled && v.verticalUploadId) || v.uploadId;
}

/**
 * The file a post goes out with. A finished overlay burn counts only if it was made from the
 * current working video, so a result from an earlier video is never used.
 */
export function uploadIdToPost(v: {
  uploadId: string | null;
  verticalEnabled: boolean;
  verticalUploadId: string | null;
  burnStatus: string;
  burnUploadId: string | null;
  burnSourceId: string | null;
}): string | null {
  const working = workingUploadId(v);
  return v.burnStatus === "done" && v.burnUploadId && v.burnSourceId === working ? v.burnUploadId : working;
}

/**
 * Where the AI tools take their stills from, so they see the video that will be posted. `from` is
 * tried in order until one gives stills. `key` changes whenever that video does.
 * An edited video is only read from its own upload: the chosen file and the preview can show
 * another version.
 */
export function stillsSource(v: { uploadId: string | null; postedId: string | null; hasFile: boolean }): {
  key: string;
  from: Array<"file" | "upload" | "preview">;
} {
  const edited = v.postedId !== null && v.postedId !== v.uploadId;
  if (v.hasFile && !edited) return { key: "file", from: ["file"] };
  // The preview stands in for an AI clip whose captioned file is still being made.
  return { key: `upload:${v.postedId ?? ""}`, from: edited ? ["upload"] : v.postedId ? ["upload", "preview"] : ["preview"] };
}

/** Only a conversion that is still running holds up a post. After a failed one, the original is posted. */
export function conversionRunning(verticalEnabled: boolean, status: string): boolean {
  return verticalEnabled && (status === "pending" || status === "processing");
}

/** True for a frame this page captured itself, as opposed to a thumbnail the user picked. */
export function isAutoThumbnailPath(path: string | null | undefined): boolean {
  return /\/thumbnails\/\d+-auto\.jpg$/.test(path ?? "");
}

// ── When to post ─────────────────────────────────────────────────────────────

export const PAST_TIME_MESSAGE = "That time has already passed. Pick a later time, or choose \"Now\" to publish right away.";

/** True when a "YYYY-MM-DDTHH:mm" local time is more than a minute behind `now`. */
export function isPastLocalTime(local: string, now: number): boolean {
  return new Date(local).getTime() < now - 60_000;
}
