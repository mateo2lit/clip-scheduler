import { createHash } from "crypto";
import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext, requireOwner } from "@/lib/teamAuth";
import { getPlanFromPriceId, getStripe } from "@/lib/stripe";
import { pickLiveSubscription, teamFieldsFor } from "@/lib/subscriptionState";
import { completeOnboarding } from "@/lib/completeOnboarding";
import { TRIAL_DAYS } from "@/lib/plans";

const isMissing = (err: any) => err?.code === "resource_missing";

/** What Stripe answers, or null when it doesn't know the object. Any other error is thrown. */
async function unlessMissing<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (err: any) {
    if (isMissing(err)) return null;
    throw err;
  }
}

/**
 * Every subscription this customer has had, and whether new ones can still be sold to them.
 * Stripe keeps the history of a deleted customer, but refuses to check them out.
 */
async function lookUpCustomer(customerId: string): Promise<{ usable: boolean; subscriptions: Stripe.Subscription[] }> {
  const customer = await unlessMissing(getStripe().customers.retrieve(customerId));
  const list = await unlessMissing(getStripe().subscriptions.list({ customer: customerId, status: "all", limit: 100 }));
  return { usable: !!customer && !customer.deleted, subscriptions: list?.data ?? [] };
}

/** Closes checkouts left open in other tabs. False when one of them could still be, or was, paid. */
async function closeOpenCheckouts(customerId: string): Promise<boolean> {
  const sessions = getStripe().checkout.sessions;
  const open = await sessions.list({ customer: customerId, status: "open", limit: 100 });
  for (const { id } of open.data) {
    try {
      await sessions.expire(id);
    } catch (err: any) {
      console.error("Stripe checkout: could not close an older checkout:", err?.message);
      if ((await sessions.retrieve(id)).status !== "expired") return false;
    }
  }
  return true;
}

async function createCustomer(teamId: string, staleCustomerId: string | null): Promise<string> {
  // Look up team owner email for customer creation
  const { data: owner } = await supabaseAdmin
    .from("team_members")
    .select("user_id")
    .eq("team_id", teamId)
    .eq("role", "owner")
    .single();

  let email: string | undefined;
  if (owner) {
    const { data: userData } = await supabaseAdmin.auth.admin.getUserById(owner.user_id);
    email = userData?.user?.email ?? undefined;
  }

  // Same key for the same request, so two tabs opened at once share one customer.
  const key = createHash("sha256").update([teamId, email ?? "", staleCustomerId ?? ""].join("|")).digest("hex");
  const customer = await getStripe().customers.create(
    { email, metadata: { team_id: teamId } },
    { idempotencyKey: `team-customer-${key}` }
  );

  // Subscription events find the team by this id, so a failed save must stop the checkout.
  const { error } = await supabaseAdmin
    .from("teams")
    .update({ stripe_customer_id: customer.id })
    .eq("id", teamId);
  if (error) throw new Error(`saving the Stripe customer: ${error.message}`);

  return customer.id;
}

export async function POST(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;

    const { teamId, role } = result.ctx;
    const ownerCheck = requireOwner(role);
    if (ownerCheck) return ownerCheck;

    const body = await req.json().catch(() => ({}));
    const { priceId } = body;

    if (!priceId) {
      return NextResponse.json({ error: "Missing priceId" }, { status: 400 });
    }
    if (typeof priceId !== "string" || getPlanFromPriceId(priceId) === "none") {
      return NextResponse.json({ error: "That plan isn't available. Refresh the page and try again." }, { status: 400 });
    }

    // Get team to check for existing Stripe customer and prior subscription history
    const { data: team, error: teamError } = await supabaseAdmin
      .from("teams")
      .select("stripe_customer_id, plan_status, stripe_subscription_id")
      .eq("id", teamId)
      .single();
    if (teamError || !team) throw new Error(`loading the team: ${teamError?.message ?? "not found"}`);

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
    const stripe = getStripe();

    // Ask Stripe what this customer has now: our own row can be behind (a webhook still on its way)
    // or hold the id of a subscription that has since ended.
    const known = team.stripe_customer_id ? await lookUpCustomer(team.stripe_customer_id) : null;
    const subscriptions = [...(known?.subscriptions ?? [])];
    if (team.stripe_subscription_id && !subscriptions.some((s) => s.id === team.stripe_subscription_id)) {
      const stored = await unlessMissing(stripe.subscriptions.retrieve(team.stripe_subscription_id));
      if (stored) subscriptions.push(stored);
    }

    // One live subscription per team: send them to the billing portal instead of selling a second one.
    const live = pickLiveSubscription(subscriptions);
    if (live) {
      const customer = typeof live.customer === "string" ? live.customer : live.customer.id;
      // They already pay, so give them what they pay for now rather than at the next webhook.
      // A price we no longer sell says nothing about the plan, so it leaves the saved one alone.
      const { plan, ...fields } = teamFieldsFor(live, getPlanFromPriceId);
      const { error: syncError } = await supabaseAdmin
        .from("teams")
        .update({ stripe_customer_id: customer, ...fields, ...(plan === "none" ? {} : { plan }) })
        .eq("id", teamId);
      if (syncError) console.error("Stripe checkout: could not refresh the team's plan:", syncError.message);
      await completeOnboarding(teamId);

      const portal = await stripe.billingPortal.sessions.create({
        customer,
        return_url: `${siteUrl}/settings?tab=subscription`,
      });
      return NextResponse.json({ url: portal.url, existing_subscription: true });
    }

    // Only offer trial to teams that have never had a subscription
    const hadPriorSubscription = !!team.stripe_subscription_id || subscriptions.length > 0;

    let customerId = team.stripe_customer_id as string | null;
    if (!customerId || !known?.usable) {
      customerId = await createCustomer(teamId, customerId);
    } else if (!(await closeOpenCheckouts(customerId))) {
      return NextResponse.json(
        { error: "Another checkout for your team is still open or was just paid. Wait a minute, then try again." },
        { status: 409 }
      );
    }

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: "subscription",
      line_items: [{ price: priceId, quantity: 1 }],
      subscription_data: hadPriorSubscription ? {} : { trial_period_days: TRIAL_DAYS },
      allow_promotion_codes: true,
      success_url: `${siteUrl}/welcome`,
      cancel_url: body.returnTo === "onboarding"
        ? `${siteUrl}/onboarding?step=plan&period=${body.billingPeriod === "annual" ? "annual" : "monthly"}`
        : `${siteUrl}/settings?tab=subscription&checkout=canceled`,
      metadata: { team_id: teamId },
    });

    return NextResponse.json({ url: session.url });
  } catch (err: any) {
    console.error("Stripe checkout error:", err);
    return NextResponse.json({ error: "Failed to create checkout session" }, { status: 500 });
  }
}
