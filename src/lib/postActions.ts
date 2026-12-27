/**
 * Cancel, reschedule, retry and edit all go through the server. These helpers turn every answer
 * into "done" or a message the user can read, so a refused request never looks like it worked.
 * Import-free so it can be unit-tested standalone (scripts/test-post-actions.mjs).
 */
export type ActionResult = { ok: true; body: any } | { ok: false; message: string; code?: string; needsConfirm?: true };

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
    if (!res.ok || json?.ok === false) {
      return {
        ok: false,
        message: actionErrorMessage(res.status, json?.error),
        ...(typeof json?.code === "string" ? { code: json.code } : {}),
        ...(json?.needs_confirm === true ? { needsConfirm: true as const } : {}),
      };
    }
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
 * An API post that no person approved goes to approval instead of being sent.
 *
 * The server doesn't retry a post that may already be live until its owner says so. With `ask`, the
 * others are sent first and then each of these is asked about: a yes sends it, a no leaves it alone.
 * Without `ask` they are in `failed`, with the server's reason, so no page can overlook them.
 */
export async function retryPosts(
  getToken: () => Promise<string | null>,
  ids: string[],
  ask?: (id: string) => boolean
): Promise<PerPostResult & { statusOf: (id: string) => "scheduled" | "ig_processing" | "pending_approval" }> {
  const rechecking = new Set<string>();
  const toApproval = new Set<string>();
  const mayBeLive = new Set<string>();
  const send = (list: string[], body?: unknown) =>
    runPerPost(list, async (id) => {
      const r = await sendAction(getToken, `/api/scheduled-posts/${id}/retry`, "PATCH", body);
      if (!r.ok && r.code === "needs_confirm") mayBeLive.add(id);
      if (r.ok && r.body?.rechecking === true) rechecking.add(id);
      if (r.ok && r.body?.status === "pending_approval") toApproval.add(id);
      return r;
    });

  const result = await send(ids);
  if (ask && mayBeLive.size > 0) {
    result.failed = result.failed.filter((f) => !mayBeLive.has(f.id));
    for (const id of Array.from(mayBeLive)) {
      if (!ask(id)) continue;
      const again = await send([id], { confirm: true });
      result.done.push(...again.done);
      result.failed.push(...again.failed);
    }
  }
  return { ...result, statusOf: (id) => (rechecking.has(id) ? "ig_processing" : toApproval.has(id) ? "pending_approval" : "scheduled") };
}

/** The question before a post that may already be live is sent again. */
export function mayBeLiveQuestion(platform: string): string {
  return (
    `This post may already be on ${platform}. We couldn't confirm it.\n\n` +
    `Look on ${platform} first. If it's already there, choose Cancel, or it will be posted twice.\n\n` +
    `Post it to ${platform} again?`
  );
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
