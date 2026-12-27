import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getStripe, getPlanFromPriceId } from "@/lib/stripe";
import { isLiveStatus, pickLiveSubscription, planStatusFor, teamFieldsFor } from "@/lib/subscriptionState";
import { completeOnboarding } from "@/lib/completeOnboarding";
import { emailTrialEnding, emailTrialStarted } from "@/lib/trialEmails";
import Stripe from "stripe";

/** Supabase reports a failed write in `error` rather than throwing; surface it as a 500 so Stripe retries. */
function check(result: { error: { message?: string } | null }, what: string) {
  if (result.error) throw new Error(`${what}: ${result.error.message ?? "database error"}`);
}

/** The team this Stripe customer pays for, or null when there is none. */
async function teamForCustomer(customerId: string) {
  const { data, error } = await supabaseAdmin
    .from("teams")
    .select("id, stripe_subscription_id")
    .eq("stripe_customer_id", customerId)
    .single();
  // PGRST116 = no single matching team: nothing to update.
  if (error && error.code !== "PGRST116") check({ error }, "team lookup");
  return data ?? null;
}

/** The columns to write. A price we don't know says nothing about the plan, so the saved one stays. */
function teamFields(subscription: Stripe.Subscription) {
  const { plan, ...fields } = teamFieldsFor(subscription, getPlanFromPriceId);
  if (plan === "none") {
    console.error("Stripe webhook: price is not one of our plans. subscription:", subscription.id);
    return fields;
  }
  return { ...fields, plan };
}

/** The invoice's subscription id. Older webhook API versions put it on the invoice itself. */
function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const sub = invoice.parent?.subscription_details?.subscription ?? (invoice as any).subscription ?? null;
  return typeof sub === "string" ? sub : sub?.id ?? null;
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

        // A resent event about a subscription that has ended must not replace a newer one.
        const live = isLiveStatus(subscription.status);
        if (!live) {
          const { data: team, error } = await supabaseAdmin
            .from("teams")
            .select("stripe_subscription_id")
            .eq("id", teamId)
            .maybeSingle();
          check({ error }, "checkout team lookup");
          if (team?.stripe_subscription_id && team.stripe_subscription_id !== subscription.id) break;
        }

        check(
          await supabaseAdmin.from("teams").update(teamFields(subscription)).eq("id", teamId),
          "checkout team update",
        );
        // They have paid, so the app must not ask them to pick a plan again.
        if (live) await completeOnboarding(teamId);
        await emailTrialStarted(teamId, subscription);

        break;
      }

      case "customer.subscription.trial_will_end": {
        // Stripe sends this a few days before a trial ends. It only leads to an email. The
        // subscription is read again, because it may have been cancelled or paid since.
        const eventSubscription = event.data.object as Stripe.Subscription;
        const subscription = await getStripe().subscriptions.retrieve(eventSubscription.id);
        const team = await teamForCustomer(subscription.customer as string);
        if (!team || (team.stripe_subscription_id && team.stripe_subscription_id !== subscription.id)) break;
        await emailTrialEnding(team.id, subscription, event.created);

        break;
      }

      case "customer.subscription.updated": {
        // Stripe does not guarantee event order, so apply the subscription as it is now
        // rather than this event's snapshot; a late, older event then rewrites the current state.
        const eventSubscription = event.data.object as Stripe.Subscription;
        const subscription = await getStripe().subscriptions.retrieve(eventSubscription.id);
        const customerId = subscription.customer as string;

        const team = await teamForCustomer(customerId);
        if (!team) break;

        // An event about another subscription only counts when that one is paid for: a finished
        // or failing duplicate must not switch off the plan the team is on.
        const isStored = !team.stripe_subscription_id || team.stripe_subscription_id === subscription.id;
        const status = planStatusFor(subscription.status);
        if (!isStored && status !== "active" && status !== "trialing") break;

        check(
          await supabaseAdmin.from("teams").update(teamFields(subscription)).eq("id", team.id),
          "subscription team update",
        );

        break;
      }

      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId = subscription.customer as string;

        const team = await teamForCustomer(customerId);
        if (!team) break;
        if (team.stripe_subscription_id && team.stripe_subscription_id !== subscription.id) break;

        // The customer may still pay for another subscription: move the team to that one.
        const { data: all } = await getStripe().subscriptions.list({ customer: customerId, limit: 100 });
        const live = pickLiveSubscription(all.filter((s) => s.id !== subscription.id));

        check(
          await supabaseAdmin
            .from("teams")
            .update(live ? teamFields(live) : { plan: "none", plan_status: "canceled" })
            .eq("id", team.id),
          "subscription deleted team update",
        );

        break;
      }

      case "invoice.payment_failed": {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId = invoice.customer as string;

        const subscriptionId = invoiceSubscriptionId(invoice);
        if (!subscriptionId) break;
        const team = await teamForCustomer(customerId);
        if (!team) break;
        if (team.stripe_subscription_id && subscriptionId !== team.stripe_subscription_id) break;

        // This event can arrive after the payment went through or the plan ended, so write what
        // the subscription is now.
        const subscription = await getStripe().subscriptions.retrieve(subscriptionId);

        check(
          await supabaseAdmin
            .from("teams")
            .update({ plan_status: planStatusFor(subscription.status) })
            .eq("id", team.id),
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
