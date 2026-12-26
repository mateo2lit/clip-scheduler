import { supabaseAdmin } from "@/lib/supabaseAdmin";

/**
 * Marks a paying team's onboarding as finished, so the dashboard stops sending them back to the
 * plan picker when they never reached /welcome. Best effort: /welcome still does the same.
 */
export async function completeOnboarding(teamId: string): Promise<void> {
  try {
    const { error } = await supabaseAdmin
      .from("teams")
      .update({ onboarding_completed_at: new Date().toISOString() })
      .eq("id", teamId)
      .is("onboarding_completed_at", null);
    if (error) console.error("Could not mark onboarding complete:", error.message);
  } catch (e: any) {
    console.error("Could not mark onboarding complete:", e?.message);
  }
}
