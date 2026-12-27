import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getStripe } from "@/lib/stripe";
import { revokeAccounts } from "@/lib/platformRevoke";
import { isOwnStoragePath } from "@/lib/ownership";
import { getUploadsBucket } from "@/lib/uploadsBucket";
import { ACCOUNT_REMOVED_MESSAGE } from "@/lib/postingRules";
import { hasLivePlan } from "@/lib/workspaces";

/**
 * Deletes a user's account: their subscription, then their data, then their login.
 *
 * Rules this file keeps:
 * - Everything is read and every subscription is cancelled before the first delete, so a
 *   problem there leaves the account untouched.
 * - Every step is checked. The first failure stops the run and is reported as a failure.
 * - Every step can run again, and the login goes last, so the user can retry.
 * - Rows are only deleted when they are the user's own or belong to a team the user owns, and
 *   files only when they are inside the user's or that team's folder.
 */
export type AccountDeletionResult = { ok: true } | { ok: false; status: number; error: string };

const PAGE = 1000;
const FILES_PER_REQUEST = 100;
const IDS_PER_REQUEST = 100;
/** Paths are long and go in the query's address, so fewer of them fit. */
const PATHS_PER_REQUEST = 25;

/** Bucket the app writes avatars, brand files and audio chunks to, whatever the uploads bucket is. */
const APP_BUCKET = "clips";

const NOTHING_DELETED = "Nothing was deleted.";

type Result = { data?: any; error: { message?: string; code?: string } | null };

class StepError extends Error {}

function must<T extends Result>(result: T, step: string): T {
  if (result.error) throw new StepError(`${step}: ${result.error.message ?? "database error"}`);
  return result;
}

/** A table or column this database doesn't have holds nothing to delete. */
function isMissingSchema(error: { code?: string } | null): boolean {
  return ["42P01", "42703", "PGRST204", "PGRST205"].includes(error?.code ?? "");
}

function mustIfPresent<T extends Result>(result: T, step: string): T {
  return isMissingSchema(result.error) ? { ...result, data: null, error: null } : must(result, step);
}

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Every row a query matches, read page by page (one answer holds at most 1000 rows). */
async function allRows(query: () => any, step: string, optional = false): Promise<any[]> {
  const rows: any[] = [];
  for (let from = 0; ; from += PAGE) {
    const result: Result = await query().order("id", { ascending: true }).range(from, from + PAGE - 1);
    const { data } = optional ? mustIfPresent(result, step) : must(result, step);
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < PAGE) return rows;
  }
}

const isGoneInStripe = (e: any) => e?.code === "resource_missing";

/** Ids of the customer's checkouts that can still be paid. None when Stripe doesn't know the customer. */
async function openCheckouts(customer: string): Promise<string[]> {
  const ids: string[] = [];
  try {
    let after: string | undefined;
    do {
      const page = await getStripe().checkout.sessions.list({
        customer, status: "open", limit: 100, ...(after ? { starting_after: after } : {}),
      });
      ids.push(...page.data.map((s) => s.id));
      after = page.has_more ? page.data[page.data.length - 1]?.id : undefined;
    } while (after);
  } catch (e: any) {
    if (!isGoneInStripe(e)) throw e;
  }
  return ids;
}

/**
 * Cancels every subscription of a team at Stripe, and closes checkouts still open for it.
 * Throws when Stripe can't confirm that nothing is left to bill.
 */
async function cancelSubscriptions(team: {
  id: string;
  plan_status?: string | null;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
}): Promise<void> {
  const customer = team.stripe_customer_id;
  const saved = team.stripe_subscription_id;
  if (!customer && !saved) return;

  const stripe = getStripe();
  const ids = new Set<string>(saved ? [saved] : []);
  let confirmed = false;

  if (customer) {
    // Checkouts are closed before the subscriptions are listed, so none of them can turn into a
    // new subscription that the list below misses.
    for (const id of await openCheckouts(customer)) {
      try {
        await stripe.checkout.sessions.expire(id);
      } catch (e: any) {
        // It may have been paid or have run out meanwhile; only one that is still open is a problem
        const session = await stripe.checkout.sessions.retrieve(id);
        if (session.status === "open") throw e;
        const bought = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
        if (bought) ids.add(bought);
      }
    }
    try {
      let after: string | undefined;
      do {
        const page = await stripe.subscriptions.list({
          customer, status: "all", limit: 100, ...(after ? { starting_after: after } : {}),
        });
        for (const s of page.data) {
          if (s.status === "canceled" || s.status === "incomplete_expired") ids.delete(s.id);
          else ids.add(s.id);
        }
        after = page.has_more ? page.data[page.data.length - 1]?.id : undefined;
      } while (after);
      confirmed = true;
    } catch (e: any) {
      if (!isGoneInStripe(e)) throw e;
    }
  }

  for (const id of ids) {
    try {
      await stripe.subscriptions.cancel(id);
      confirmed = true;
    } catch (e: any) {
      // Stripe gives this answer for a subscription that was already cancelled
      if (!isGoneInStripe(e)) throw e;
    }
  }

  // We say the plan runs and Stripe knows neither the customer nor the subscription: don't guess.
  if (!confirmed && hasLivePlan(team)) {
    throw new Error(`Stripe knows neither the customer nor the subscription of team ${team.id}`);
  }
}

/** Every file under a folder, including its subfolders. */
async function filesUnder(bucket: string, folder: string): Promise<string[]> {
  const files: string[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabaseAdmin.storage
      .from(bucket)
      .list(folder, { limit: PAGE, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new StepError(`list files: ${error.message}`);
    for (const entry of data ?? []) {
      const path = `${folder}/${entry.name}`;
      // Storage lists a subfolder as an entry without an id
      if (entry.id) files.push(path);
      else files.push(...(await filesUnder(bucket, path)));
    }
    if ((data?.length ?? 0) < PAGE) return files;
  }
}

export async function deleteAccount(userId: string): Promise<AccountDeletionResult> {
  if (!userId) return { ok: false, status: 400, error: NOTHING_DELETED };

  // ── 1. Look before touching anything ───────────────────────────────────────
  let ownedTeams: any[];
  let email: string | null;
  try {
    ownedTeams = await allRows(() => supabaseAdmin.from("teams").select("*").eq("owner_id", userId), "read teams");
    const ownedIds = ownedTeams.map((t) => t.id);

    const { data: ownerRows } = must(
      await supabaseAdmin.from("team_members").select("team_id").eq("user_id", userId).eq("role", "owner"),
      "read memberships"
    );
    const { data: otherOwners } = ownedIds.length > 0
      ? must(
          await supabaseAdmin.from("team_members").select("team_id").in("team_id", ownedIds).eq("role", "owner").neq("user_id", userId),
          "read team owners"
        )
      : { data: [] };
    // Two people look like the owner of one team: a person has to sort that out first.
    if ((ownerRows ?? []).some((m: any) => !ownedIds.includes(m.team_id)) || (otherOwners ?? []).length > 0) {
      console.error("[Account Delete] ownership of a team is unclear. user_id:", userId);
      return {
        ok: false,
        status: 409,
        error: `We couldn't confirm who owns your team, so we stopped. ${NOTHING_DELETED} Please contact support and we'll sort it out.`,
      };
    }

    const { data: userData, error: userErr } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (userErr) throw new StepError(`read user: ${userErr.message}`);
    email = userData?.user?.email?.toLowerCase() ?? null;
  } catch (e: any) {
    console.error("[Account Delete] stopped before deleting anything:", e?.message);
    return { ok: false, status: 500, error: `Something went wrong. ${NOTHING_DELETED} Please try again.` };
  }

  // ── 2. Stop the billing ────────────────────────────────────────────────────
  try {
    for (const team of ownedTeams) await cancelSubscriptions(team);
  } catch (e: any) {
    console.error("[Account Delete] Stripe cancellation failed, nothing deleted. user_id:", userId, "error:", e?.message);
    return {
      ok: false,
      status: 502,
      error: `We couldn't confirm that your subscription was cancelled, so we stopped. ${NOTHING_DELETED} Please try again in a few minutes, or contact support if it keeps happening.`,
    };
  }

  // ── 3. Delete the data, then the login ─────────────────────────────────────
  try {
    await deleteData(userId, email, ownedTeams.map((t) => t.id));
  } catch (e: any) {
    console.error("[Account Delete] stopped part way. user_id:", userId, "error:", e?.message);
    const billing = ownedTeams.some((t) => t.stripe_subscription_id) ? " Your subscription is cancelled." : "";
    return {
      ok: false,
      status: 500,
      error: `We couldn't finish deleting your account.${billing} Some of your data may already be deleted, but your account still exists. Please try again, or contact support so we can finish it.`,
    };
  }

  const { error: authErr } = await supabaseAdmin.auth.admin.deleteUser(userId);
  // "Not found" means a second click already got here
  if (authErr && (authErr as any).status !== 404 && (authErr as any).code !== "user_not_found") {
    console.error("[Account Delete] data deleted, login not deleted. user_id:", userId, "error:", authErr.message);
    return {
      ok: false,
      status: 500,
      error: "Your data was deleted, but we couldn't close your login. Please try again, or contact support so we can finish it.",
    };
  }

  return { ok: true };
}

async function deleteData(userId: string, email: string | null, ownedIds: string[]): Promise<void> {
  /** Runs `query` for the user's own rows and for the rows of the teams they own. */
  const byUserAndTeams = async <T>(run: (column: string, values: string[]) => Promise<T>): Promise<T[]> => {
    const out = [await run("user_id", [userId])];
    if (ownedIds.length > 0) out.push(await run("team_id", ownedIds));
    return out;
  };
  const readAll = async (table: string, columns: string, optional = false) => {
    const lists = await byUserAndTeams((column, values) =>
      allRows(() => supabaseAdmin.from(table).select(columns).in(column, values), `read ${table}`, optional));
    return [...new Map(lists.flat().map((r) => [r.id, r])).values()];
  };
  const deleteAll = (table: string, optional = false) =>
    byUserAndTeams(async (column, values) => {
      const result = await supabaseAdmin.from(table).delete().in(column, values);
      return optional ? mustIfPresent(result, `delete ${table}`) : must(result, `delete ${table}`);
    });

  const uploadsBucket = getUploadsBucket();

  /**
   * Removes files, except those that someone else's upload or post (as its thumbnail) in a team
   * this user doesn't own still uses. Removing a file that is already gone is fine.
   */
  const removeFiles = async (bucket: string, paths: Iterable<string>) => {
    const inOwnTeam = (path: string) => ownedIds.some((id) => path.startsWith(`${id}/`));
    const wanted = new Set(paths);
    for (const part of chunks([...wanted].filter((path) => !inOwnTeam(path)), PATHS_PER_REQUEST)) {
      for (const [table, column] of [["uploads", "file_path"], ["scheduled_posts", "thumbnail_path"]]) {
        const rows = await allRows(
          () => supabaseAdmin.from(table).select(`id, team_id, ${column}`).in(column, part).neq("user_id", userId),
          "check shared files",
          column === "thumbnail_path"
        );
        for (const r of rows) if (!ownedIds.includes(r.team_id)) wanted.delete(r[column]);
      }
    }
    for (const part of chunks([...wanted], FILES_PER_REQUEST)) {
      const { error } = await supabaseAdmin.storage.from(bucket).remove(part);
      if (error) throw new StepError(`remove files: ${error.message}`);
    }
  };

  // API keys before anything else, so no assistant can add posts or uploads meanwhile. Their upload
  // tickets and the log of what they did go too. (These tables may not be in this database yet.)
  // Connected AI apps go the same way; their codes and tokens go with them in the database.
  for (const table of ["api_keys", "oauth_connections", "upload_tickets", "api_audit_log"]) await deleteAll(table, true);

  // Posts first: nothing may be published once deletion has begun. Their thumbnails go just
  // before them, because only the posts say which thumbnails in another team are this user's.
  const posts = await readAll("scheduled_posts", "id, team_id, thumbnail_path", true);
  await removeFiles(uploadsBucket, posts
    .filter((p) => isOwnStoragePath(p.thumbnail_path, { teamId: p.team_id ?? "", userId }))
    .map((p) => p.thumbnail_path));
  await deleteAll("scheduled_posts");

  // Connected accounts next, ending our access at the platforms first (YouTube's policy requires it).
  const accounts = await readAll("platform_accounts", "id, team_id, user_id, provider, platform_user_id, refresh_token, access_token, expiry");
  // Teammates' posts still waiting on one of these accounts are stopped with the reason, as when an
  // account is disconnected. Afterwards nothing on the post says which account it was for.
  for (const ids of chunks(accounts.map((a) => a.id), IDS_PER_REQUEST)) {
    must(
      await supabaseAdmin
        .from("scheduled_posts")
        .update({ status: "failed", last_error: ACCOUNT_REMOVED_MESSAGE })
        .in("platform_account_id", ids)
        .in("status", ["scheduled", "pending_approval"]),
      "stop teammates' posts"
    );
  }
  await revokeAccounts(accounts);
  await deleteAll("platform_accounts");

  // In a team they don't own, a teammate's post may use a video this user uploaded. That video
  // stays with the team, under the teammate's name.
  const uploads = await readAll("uploads", "id, user_id, team_id, bucket, file_path");
  const sharedIds = uploads.filter((u) => !ownedIds.includes(u.team_id)).map((u) => u.id);
  for (const ids of chunks(sharedIds, IDS_PER_REQUEST)) {
    const users = await allRows(
      () => supabaseAdmin.from("scheduled_posts").select("id, upload_id, user_id").in("upload_id", ids).neq("user_id", userId),
      "read teammates' posts"
    );
    for (const [uploadId, teammate] of new Map(users.map((p) => [p.upload_id, p.user_id]))) {
      must(await supabaseAdmin.from("uploads").update({ user_id: teammate }).eq("id", uploadId), "hand over a shared video");
    }
  }

  // Files go before the rows that name them, so a retry can still find them. A path from a row
  // counts only when it is in the folder of that row's team or of the user.
  const files = new Map<string, Set<string>>();
  const addFile = (bucket: string, path: string) => {
    if (!files.has(bucket)) files.set(bucket, new Set());
    files.get(bucket)!.add(path);
  };
  let outside = 0;
  for (const u of uploads) {
    if (isOwnStoragePath(u.file_path, { teamId: u.team_id ?? "", userId })) addFile(u.bucket || uploadsBucket, u.file_path);
    else if (u.file_path) outside += 1;
  }
  if (outside > 0) console.warn(`[Account Delete] left ${outside} file(s) that are outside the user's and team's folders`);

  const jobs = await readAll("ai_clip_jobs", "id", true);
  for (const ids of chunks(jobs.map((j) => j.id), IDS_PER_REQUEST)) {
    const audioChunks = await allRows(
      () => supabaseAdmin.from("ai_clip_audio_chunks").select("id, job_id, storage_path").in("job_id", ids),
      "read audio chunks",
      true
    );
    for (const c of audioChunks) {
      const [, inFolder] = String(c.storage_path ?? "").split(/^ai_audio_chunks\//);
      if (isOwnStoragePath(inFolder, { teamId: c.job_id, userId: "" })) addFile(APP_BUCKET, c.storage_path);
    }
  }

  for (const bucket of new Set([uploadsBucket, APP_BUCKET])) {
    for (const folder of [userId, ...ownedIds, ...ownedIds.map((id) => `avatars/${id}`)]) {
      for (const path of await filesUnder(bucket, folder)) addFile(bucket, path);
    }
  }
  for (const [bucket, paths] of files) await removeFiles(bucket, paths);

  // Rows that point at uploads go before the uploads.
  for (const table of ["import_jobs", "vertical_conversions", "overlay_burn_jobs", "ai_clip_jobs"]) {
    await deleteAll(table, true);
  }
  await deleteAll("uploads");
  await deleteAll("support_tickets", true);
  for (const table of ["notification_preferences", "platform_defaults"]) {
    mustIfPresent(await supabaseAdmin.from(table).delete().eq("user_id", userId), `delete ${table}`);
  }

  // Invites they sent block the login's deletion; invites to their address hold their email.
  must(await supabaseAdmin.from("team_invites").delete().eq("invited_by", userId), "delete invites");
  if (email) must(await supabaseAdmin.from("team_invites").delete().eq("email", email), "delete invites");

  // The teams they own. Teammates fall back to the workspace they had before, or get one of
  // their own on their next visit (getTeamContext).
  if (ownedIds.length > 0) {
    must(await supabaseAdmin.from("team_invites").delete().in("team_id", ownedIds), "delete team invites");
    must(await supabaseAdmin.from("team_members").delete().in("team_id", ownedIds), "delete team members");
    must(await supabaseAdmin.from("teams").delete().in("id", ownedIds).eq("owner_id", userId), "delete teams");
  }
  must(await supabaseAdmin.from("team_members").delete().eq("user_id", userId), "delete memberships");
}
