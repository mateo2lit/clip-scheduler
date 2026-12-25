import Stripe from 'stripe';

let _stripe: Stripe | null = null;

export function getStripe(): Stripe {
  if (!_stripe) {
    _stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
  }
  return _stripe;
}

/**
 * The plan a price belongs to, or 'none' for a price we don't sell. The NEXT_PUBLIC_ ids are the
 * ones the pricing buttons send, so a server-side id that is missing cannot leave a buyer without a plan.
 */
export function getPlanFromPriceId(priceId: string): 'creator' | 'team' | 'none' {
  if (!priceId) return 'none';
  if (priceId === process.env.STRIPE_CREATOR_PRICE_ID) return 'creator';
  if (priceId === process.env.STRIPE_TEAM_PRICE_ID) return 'team';
  if (priceId === process.env.STRIPE_CREATOR_ANNUAL_PRICE_ID) return 'creator';
  if (priceId === process.env.STRIPE_TEAM_ANNUAL_PRICE_ID) return 'team';
  if (priceId === process.env.NEXT_PUBLIC_STRIPE_CREATOR_PRICE_ID) return 'creator';
  if (priceId === process.env.NEXT_PUBLIC_STRIPE_TEAM_PRICE_ID) return 'team';
  if (priceId === process.env.NEXT_PUBLIC_STRIPE_CREATOR_ANNUAL_PRICE_ID) return 'creator';
  if (priceId === process.env.NEXT_PUBLIC_STRIPE_TEAM_ANNUAL_PRICE_ID) return 'team';
  return 'none';
}
