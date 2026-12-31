import { readFreeRemaining } from "@/lib/freePosts";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { getStripe } from "@/lib/stripe";
import { subscriptionSummary } from "@/lib/subscriptionState";

export async function GET(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { teamId } = result.ctx;

    const [teamResult, postsResult] = await Promise.all([
      supabaseAdmin
        .from("teams")
        .select("*")
        .eq("id", teamId)
        .single(),
      supabaseAdmin
        .from("scheduled_posts")
        .select("id", { count: "exact", head: true })
        .eq("team_id", teamId)
        .eq("status", "posted"),
    ]);

    if (teamResult.error || !teamResult.data) {
      return NextResponse.json({ error: "Team not found" }, { status: 404 });
    }

    const team = teamResult.data;
    const postedCount = postsResult.count ?? 0;

    let billing: ReturnType<typeof subscriptionSummary> | null = null;
    if (team.stripe_subscription_id) {
      try {
        billing = subscriptionSummary(await getStripe().subscriptions.retrieve(team.stripe_subscription_id));
      } catch (e: any) {
        // Non-critical: the plan still shows, without its price and dates.
        console.error("GET /api/team/plan: could not read the subscription:", e?.message);
      }
    }

    return NextResponse.json({
      ok: true,
      plan: team.plan || "none",
      plan_status: team.plan_status || "inactive",
      trial_ends_at: team.trial_ends_at || null,
      current_period_end: billing?.currentPeriodEnd ?? null,
      // Set when a cancellation is pending: the day access ends.
      cancels_at: billing?.cancelsAt ?? null,
      billing_interval: billing?.billingInterval ?? null,
      price_amount: billing?.priceAmount ?? null,
      posted_count: postedCount,
      free_remaining: await readFreeRemaining(supabaseAdmin, teamId, team),
    });
  } catch (err: any) {
    console.error("GET /api/team/plan error:", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
