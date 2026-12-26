/**
 * Cancel, reschedule, retry and edit all go through the server. These helpers turn every answer
 * into "done" or a message the user can read, so a refused request never looks like it worked.
 * Import-free so it can be unit-tested standalone (scripts/test-post-actions.mjs).
 */
export type ActionResult = { ok: true; body: any } | { ok: false; message: string };

export const OFFLINE_MESSAGE = "Couldn't reach Clip Dash. Check your connection and try again.";
export const SIGNED_OUT_MESSAGE = "Your sign-in has expired. Refresh the page and sign in again.";

export function actionErrorMessage(status: number, error: unknown): string {
  if (status === 401) return SIGNED_OUT_MESSAGE;
  if (error === "not_scheduled") return "This post is no longer waiting. It may already be publishing.";
  // A sentence from the server is shown as it is; codes and empty answers are not.
  if (typeof error === "string" && error.includes(" ")) return error;
  return "Something went wrong. Please try again.";
}

/** Sends one request with a current sign-in token. Never throws. */
export async function sendAction(
  getToken: () => Promise<string | null>,
  url: string,
  method: "PATCH" | "DELETE",
  body?: unknown
): Promise<ActionResult> {
  try {
    const token = await getToken();
    if (!token) return { ok: false, message: SIGNED_OUT_MESSAGE };
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || json?.ok === false) return { ok: false, message: actionErrorMessage(res.status, json?.error) };
    return { ok: true, body: json };
  } catch {
    return { ok: false, message: OFFLINE_MESSAGE };
  }
}

export type PerPostResult = { done: string[]; failed: { id: string; message: string }[] };

/** Runs one action per post and keeps the posts that worked apart from the ones that did not. */
export async function runPerPost(ids: string[], action: (id: string) => Promise<ActionResult>): Promise<PerPostResult> {
  const results = await Promise.all(ids.map(async (id) => ({ id, result: await action(id) })));
  const out: PerPostResult = { done: [], failed: [] };
  for (const { id, result } of results) {
    if (result.ok) out.done.push(id);
    else out.failed.push({ id, message: result.message });
  }
  return out;
}

/**
 * Retry for several failed posts. A platform that already holds the upload is checked on instead
 * of being sent the video again (`rechecking`), so that post is processing, not waiting to post.
 */
export async function retryPosts(
  getToken: () => Promise<string | null>,
  ids: string[]
): Promise<PerPostResult & { statusOf: (id: string) => "scheduled" | "ig_processing" }> {
  const rechecking = new Set<string>();
  const result = await runPerPost(ids, async (id) => {
    const r = await sendAction(getToken, `/api/scheduled-posts/${id}/retry`, "PATCH");
    if (r.ok && r.body?.rechecking === true) rechecking.add(id);
    return r;
  });
  return { ...result, statusOf: (id) => (rechecking.has(id) ? "ig_processing" : "scheduled") };
}

/** "TikTok: reason. YouTube: reason", or just the reason when it is the same for all of them. */
export function describeFailures(failed: { id: string; message: string }[], nameOf: (id: string) => string): string {
  const messages = Array.from(new Set(failed.map((f) => f.message)));
  if (messages.length === 1) {
    const names = Array.from(new Set(failed.map((f) => nameOf(f.id)))).join(", ");
    return `${names}: ${messages[0]}`;
  }
  return failed.map((f) => `${nameOf(f.id)}: ${f.message}`).join(" ");
}
