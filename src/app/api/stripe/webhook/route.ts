import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getStripe, getPlanFromPriceId } from "@/lib/stripe";
import Stripe from "stripe";

/** Supabase reports a failed write in `error` rather than throwing; surface it as a 500 so Stripe retries. */
function check(result: { error: { message?: string } | null }, what: string) {
  if (result.error) throw new Error(`${what}: ${result.error.message ?? "database error"}`);
}

export async function POST(req: Request) {
  const body = await req.text();
  const sig = req.headers.get("stripe-signature");

  if (!sig) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  let event: Stripe.Event;

  try {
    event = getStripe().webhooks.constructEvent(
      body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET!
    );
  } catch (err: any) {
    console.error("Webhook signature verification failed:", err.message);
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        const teamId = session.metadata?.team_id;
        if (!teamId || !session.subscription) break;

        const subscription = await getStripe().subscriptions.retrieve(
          session.subscription as string
        );
        const priceId = subscription.items.data[0]?.price?.id;
        const plan = priceId ? getPlanFromPriceId(priceId) : "none";

        const trialEnd = subscription.trial_end
          ? new Date(subscription.trial_end * 1000).toISOString()
          : null;

        check(
          await supabaseAdmin
            .from("teams")
            .update({
              stripe_subscription_id: subscription.id,
              plan,
              plan_status: subscription.status === "trialing" ? "trialing" : "active",
              trial_ends_at: trialEnd,
            })
            .eq("id", teamId),
          "checkout team update",
        );

        break;
      }

      case "customer.subscription.updated": {
        // Stripe does not guarantee event order, so apply the subscription as it is now
        // rather than this event's snapshot; a late, older event then rewrites the current state.
        const eventSubscription = event.data.object as Stripe.Subscription;
        const subscription = await getStripe().subscriptions.retrieve(eventSubscription.id);
        const customerId = subscription.customer as string;

        const { data: team, error: teamError } = await supabaseAdmin
          .from("teams")
          .select("id")
          .eq("stripe_customer_id", customerId)
          .single();

        // PGRST116 = no single matching team: nothing to update, as before.
        if (teamError && teamError.code !== "PGRST116") check({ error: teamError }, "subscription team lookup");
        if (!team) break;

        const priceId = subscription.items.data[0]?.price?.id;
        const plan = priceId ? getPlanFromPriceId(priceId) : "none";

        let planStatus: string;
        switch (subscription.status) {
          case "trialing":
            planStatus = "trialing";
            break;
          case "active":
            planStatus = "active";
            break;
          case "past_due":
            planStatus = "past_due";
            break;
          case "canceled":
          case "unpaid":
            planStatus = "canceled";
            break;
          default:
            planStatus = "inactive";
        }

        const trialEnd = subscription.trial_end
          ? new Date(subscription.trial_end * 1000).toISOString()
          : null;

        check(
          await supabaseAdmin
            .from("teams")
            .update({
              stripe_subscription_id: subscription.id,
              plan,
              plan_status: planStatus,
              trial_ends_at: trialEnd,
            })
            .eq("id", team.id),
          "subscription team update",
        );

        break;
      }

      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId = subscription.customer as string;

        check(
          await supabaseAdmin
            .from("teams")
            .update({
              plan: "none",
              plan_status: "canceled",
            })
            .eq("stripe_customer_id", customerId),
          "subscription deleted team update",
        );

        break;
      }

      case "invoice.payment_failed": {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId = invoice.customer as string;

        check(
          await supabaseAdmin
            .from("teams")
            .update({ plan_status: "past_due" })
            .eq("stripe_customer_id", customerId),
          "payment failed team update",
        );

        break;
      }
    }
  } catch (err: any) {
    console.error("Webhook handler error:", err);
    return NextResponse.json({ ok: false, error: "Webhook handler failed" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
