// Nightly: rows of the AI app sign-in that nobody needs any more (called by services/apiCleanup.ts).
// On a database the sign-in script has not reached yet there is nothing to do, and that is not an error.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { dbFailure, isMissingTable } from "./db";

const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
/** Ended or run-out connections stay this long, like the activity log. */
const KEEP_ENDED = 90 * DAY;
/** An app that registered itself and has no connection. It can register again and gets the same id. */
const KEEP_UNUSED_APP = 7 * DAY;
const APPS_PER_RUN = 200;

type Deletion = PromiseLike<{ count: number | null; error: { code?: string } | null }>;

export async function pruneSignIn(): Promise<number> {
  let total = 0;
  /** False when the tables are not there. */
  const drop = async (what: string, deletion: Deletion): Promise<boolean> => {
    const { count, error } = await deletion;
    if (isMissingTable(error)) return false;
    if (error) throw dbFailure(what, error);
    total += count ?? 0;
    return true;
  };
  const from = (table: string) => supabaseAdmin.from(table).delete({ count: "exact" });

  if (!(await drop("sign-in request prune", from("oauth_requests").lt("expires_at", ago(DAY))))) return 0;
  await drop("sign-in code prune", from("oauth_codes").lt("expires_at", ago(DAY)));
  await drop("chat ticket prune", from("oauth_chat_tickets").lt("expires_at", ago(DAY)));
  await drop("access token prune", from("oauth_tokens").eq("kind", "access").lt("expires_at", ago(DAY)));
  // A used refresh token must stay until it runs out: that is how its reuse is noticed.
  await drop("refresh token prune", from("oauth_tokens").eq("kind", "refresh").lt("expires_at", ago(0)));
  await drop("unfinished sign-in prune", from("oauth_connections").is("activated_at", null).lt("created_at", ago(DAY)));
  await drop("ended connection prune", from("oauth_connections").lt("revoked_at", ago(KEEP_ENDED)));
  await drop("old connection prune", from("oauth_connections").lt("expires_at", ago(KEEP_ENDED)));

  const apps = await supabaseAdmin
    .from("oauth_clients")
    .select("client_id")
    .eq("kind", "dcr")
    .is("blocked_at", null) // a block must not be forgotten
    .lt("created_at", ago(KEEP_UNUSED_APP))
    .limit(APPS_PER_RUN);
  if (apps.error) throw dbFailure("app registration read", apps.error);
  for (const { client_id } of (apps.data ?? []) as Array<{ client_id: string }>) {
    // One by one: an app with any connection left must keep its registration, or its people are signed out.
    const used = await supabaseAdmin.from("oauth_connections").select("id").eq("client_id", client_id).limit(1);
    if (used.error) throw dbFailure("app registration check", used.error);
    if ((used.data ?? []).length === 0) await drop("app registration prune", from("oauth_clients").eq("client_id", client_id));
  }
  return total;
}
