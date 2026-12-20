import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getStripe, getPlanFromPriceId } from "@/lib/stripe";
import Stripe from "stripe";
import {
  buildPurchaseEvent,
  getInvoiceGaClientId,
  getInvoicePriceId,
  sendGa4Event,
  shouldReportPurchase,
} from "@/lib/ga4Server";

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

        await supabaseAdmin
          .from("teams")
          .update({
            stripe_subscription_id: subscription.id,
            plan,
            plan_status: subscription.status === "trialing" ? "trialing" : "active",
            trial_ends_at: trialEnd,
          })
          .eq("id", teamId);

        break;
      }

      case "customer.subscription.updated": {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId = subscription.customer as string;

        const { data: team } = await supabaseAdmin
          .from("teams")
          .select("id")
          .eq("stripe_customer_id", customerId)
          .single();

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

        await supabaseAdmin
          .from("teams")
          .update({
            stripe_subscription_id: subscription.id,
            plan,
            plan_status: planStatus,
            trial_ends_at: trialEnd,
          })
          .eq("id", team.id);

        break;
      }

      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId = subscription.customer as string;

        await supabaseAdmin
          .from("teams")
          .update({
            plan: "none",
            plan_status: "canceled",
          })
          .eq("stripe_customer_id", customerId);

        break;
      }

      case "invoice.payment_failed": {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId = invoice.customer as string;

        await supabaseAdmin
          .from("teams")
          .update({ plan_status: "past_due" })
          .eq("stripe_customer_id", customerId);

        break;
      }

      // Analytics only: reports the payment to GA4. Changes nothing in the database, and
      // its own try/catch keeps a GA failure from ever reaching the 500 path below.
      case "invoice.paid": {
        try {
          const invoice = event.data.object as Stripe.Invoice;
          // Read-only: was there an earlier paid (non-zero) invoice on this subscription?
          const hasEarlierPaidInvoice = async (subscriptionId: string, beforeInvoiceId: string) => {
            const list = await getStripe().invoices.list({ subscription: subscriptionId, status: "paid", limit: 20 });
            return list.data.some((inv) => inv.id !== beforeInvoiceId && inv.amount_paid > 0 && inv.created <= invoice.created);
          };
          if (invoice.amount_paid > 0 && (await shouldReportPurchase(invoice, hasEarlierPaidInvoice))) {
            const priceId = getInvoicePriceId(invoice);
            const plan = priceId ? getPlanFromPriceId(priceId) : "none";
            await sendGa4Event({
              clientId: getInvoiceGaClientId(invoice),
              events: [buildPurchaseEvent(invoice, plan)],
            });
          }
        } catch (err: any) {
          console.error("GA4 purchase event failed:", err?.message ?? err);
        }
        break;
      }
    }
  } catch (err: any) {
    console.error("Webhook handler error:", err);
    return NextResponse.json({ error: "Webhook handler failed" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
