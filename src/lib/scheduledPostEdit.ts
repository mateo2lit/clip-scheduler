import { blueskyTextProblem } from "./blueskyCaption";
import { isPastTime, joinCaption, PAST_TIME_MESSAGE, textPostBody, youtubeTextProblem } from "./postingRules";
import { PLATFORM_SETTINGS_COLUMNS } from "./scheduledPostSettings";

/**
 * Works out the columns to change when one scheduled post is edited (PATCH /api/scheduled-posts/[id]).
 *
 * Only fields present in the request are touched, so moving a post never rewrites its text. The
 * worker publishes a platform's own caption (`title_override` / `description_override` in that
 * platform's settings) ahead of the row's title and description, and a text post's
 * `text_post_content.body`, so an edit is written there too. An empty string or null clears a field.
 */
export function buildPostEdit(
  post: Record<string, any>,
  body: Record<string, any>,
  nowMs: number = Date.now()
): { updates: Record<string, unknown> } | { error: string } {
  const updates: Record<string, unknown> = {};
  const isText = post.post_type === "text";
  const given = (key: string) => typeof body[key] === "string" || body[key] === null;

  if (given("title")) updates.title = body.title ?? "";
  if (given("description")) updates.description = body.description ?? "";

  if (body.scheduled_for !== undefined && body.scheduled_for !== null) {
    if (typeof body.scheduled_for !== "string" || Number.isNaN(Date.parse(body.scheduled_for))) {
      return { error: "That isn't a valid date." };
    }
    // Sending back the time the post already has is not a change, even when it is due.
    const unchanged = post.scheduled_for && Date.parse(post.scheduled_for) === Date.parse(body.scheduled_for);
    if (!unchanged && isPastTime(body.scheduled_for, nowMs)) return { error: PAST_TIME_MESSAGE };
    updates.scheduled_for = body.scheduled_for;
  }

  if (Object.keys(updates).length === 0) return { error: "No fields to update" };

  if (isText && updates.description !== undefined) {
    if (!String(updates.description).trim()) return { error: "A text post can't be empty." };
    updates.text_post_content = { ...(post.text_post_content ?? {}), body: updates.description };
  }

  const column = PLATFORM_SETTINGS_COLUMNS[String(post.provider ?? "").toLowerCase()];
  const saved = column ? post[column] : null;
  if (!isText && saved && typeof saved === "object") {
    const next = { ...saved };
    let changed = false;
    for (const [field, override] of [["title", "title_override"], ["description", "description_override"]] as const) {
      if (updates[field] === undefined || !next[override]) continue;
      changed = true;
      if (updates[field]) next[override] = updates[field];
      else delete next[override];
    }
    if (changed) updates[column] = next;
  }

  const after = { ...post, ...updates } as Record<string, any>;
  const textChanged = updates.title !== undefined || updates.description !== undefined;
  if (textChanged && post.provider === "bluesky") {
    const problem = blueskyTextProblem(
      isText ? textPostBody(after.text_post_content) : after.bluesky_settings?.description_override || joinCaption(after.title, after.description)
    );
    if (problem) return { error: problem };
  }
  if (textChanged && (post.provider ?? "youtube") === "youtube") {
    if (updates.title !== undefined && !String(updates.title).trim()) return { error: "YouTube videos need a title." };
    const problem = youtubeTextProblem(after.title, after.description);
    if (problem) return { error: problem };
  }
  return { updates };
}
