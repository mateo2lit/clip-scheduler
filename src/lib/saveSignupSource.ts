import type { User } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { cleanSignupSource, NO_SOURCE, SOURCE_MAX_AGE_MS } from "@/lib/signupSource";

/** The sign-up waits no longer than this for the source to be saved. */
const MAX_WAIT_MS = 1500;

/**
 * Saves where the owner of a workspace that was just created came from: what their browser sent,
 * else what was kept with an email sign-up. Knowing nothing is saved too, as a row without values.
 * Never throws: a sign-up works the same without it, also before the signup_sources table exists.
 */
export async function saveSignupSource(teamId: string, user: User, fromBrowser?: unknown): Promise<void> {
  // Someone who lost their old team also gets a new workspace. That is not a sign-up.
  if (Date.now() - Date.parse(user.created_at) > SOURCE_MAX_AGE_MS) return;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const source = cleanSignupSource(fromBrowser) ?? cleanSignupSource(user.user_metadata?.signup_source) ?? NO_SOURCE;
    const { error } = await Promise.race([
      supabaseAdmin.from("signup_sources").insert({ team_id: teamId, ...source }),
      new Promise<{ error: { message: string } }>((resolve) => {
        timer = setTimeout(() => resolve({ error: { message: "took too long" } }), MAX_WAIT_MS);
      }),
    ]);
    if (error) console.error("[signup-source] not saved:", error.message);
  } catch (e: any) {
    console.error("[signup-source] not saved:", e?.message ?? e);
  } finally {
    clearTimeout(timer);
  }
}
