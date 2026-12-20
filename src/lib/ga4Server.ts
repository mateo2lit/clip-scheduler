// Server-side GA4 events via the Measurement Protocol. Used for `purchase`, which has to come
// from the Stripe webhook because no browser is around when a renewal or post-trial charge lands.
// Everything here is best effort: it never throws, so analytics can't break billing.
import type Stripe from "stripe";

export type Ga4Event = { name: string; params?: Record<string, unknown> };

let warnedNoSecret = false;

function measurementId(): string {
  return process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID || "G-JMCPTQSXGB";
}

/** POSTs events to GA4. Skips quietly when GA4_API_SECRET is unset. Never throws. */
export async function sendGa4Event({ clientId, events }: { clientId: string; events: Ga4Event[] }): Promise<void> {
  try {
    const secret = process.env.GA4_API_SECRET?.trim();
    if (!secret) {
      if (!warnedNoSecret) {
        warnedNoSecret = true;
        console.info("GA4_API_SECRET is not set; server-side GA4 events are skipped.");
      }
      return;
    }
    const url =
      `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(measurementId())}` +
      `&api_secret=${encodeURIComponent(secret)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: clientId,
        events: events.map((e) => ({ name: e.name, params: e.params ?? {} })),
      }),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) console.error(`GA4 Measurement Protocol answered ${res.status}`);
  } catch (err: any) {
    console.error("GA4 Measurement Protocol send failed:", err?.message ?? err);
  }
}

/**
 * Whether a paid invoice should be reported to GA4 as a `purchase`: only a subscription's FIRST
 * real payment, so the GA number means "new paying customers", not renewals.
 * - No trial: the subscription_create invoice is the first payment.
 * - With a trial: subscription_create is $0 (the caller skips it), and the first paid
 *   subscription_cycle invoice is the conversion. Later cycles are renewals.
 * Upgrades/prorations (subscription_update) and manual invoices are never counted.
 * `hasEarlierPaidInvoice` is a read-only Stripe lookup, injected so this stays testable.
 */
export async function shouldReportPurchase(
  invoice: Stripe.Invoice,
  hasEarlierPaidInvoice: (subscriptionId: string, beforeInvoiceId: string) => Promise<boolean>,
): Promise<boolean> {
  if (invoice.amount_paid <= 0) return false;
  if (invoice.billing_reason === "subscription_create") return true;
  if (invoice.billing_reason !== "subscription_cycle") return false;
  const sub = invoice.parent?.subscription_details?.subscription;
  const subscriptionId = typeof sub === "string" ? sub : sub?.id;
  if (!subscriptionId || !invoice.id) return false;
  return !(await hasEarlierPaidInvoice(subscriptionId, invoice.id));
}

/** Price id of the invoice's first line item (Stripe API 2025+: line.pricing.price_details.price). */
export function getInvoicePriceId(invoice: Stripe.Invoice): string | null {
  const price = invoice.lines?.data?.[0]?.pricing?.price_details?.price;
  if (!price) return null;
  return typeof price === "string" ? price : price.id;
}

/**
 * GA client id for an invoice: the `ga_client_id` the checkout route stored on the subscription,
 * or `stripe.<customer id>` for subscriptions created before that (or without a _ga cookie).
 */
export function getInvoiceGaClientId(invoice: Stripe.Invoice): string {
  const stored = invoice.parent?.subscription_details?.metadata?.ga_client_id;
  if (stored && /^\d+\.\d+$/.test(stored)) return stored;
  const customer = invoice.customer;
  const customerId = typeof customer === "string" ? customer : customer?.id;
  return `stripe.${customerId ?? "unknown"}`;
}

/** The GA4 `purchase` event for a paid invoice. `plan` comes from getPlanFromPriceId. */
export function buildPurchaseEvent(invoice: Stripe.Invoice, plan: string): Ga4Event {
  const priceId = getInvoicePriceId(invoice);
  return {
    name: "purchase",
    params: {
      transaction_id: invoice.id,
      value: invoice.amount_paid / 100,
      currency: invoice.currency.toUpperCase(),
      items: [{ item_id: priceId ?? "unknown", item_name: plan }],
    },
  };
}
