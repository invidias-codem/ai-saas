import { supabaseAdmin } from '@/lib/supabaseClient';
import { requirePlan, PlanAuthorizationError } from './requirePlan';

export { PlanAuthorizationError };

// Keep operator, enterprise and dated Pro entitlements on their existing path.
// The Stripe writer stores current_period_end (initially an estimate), whereas
// Ko-fi writes premium_until. Never authorize against the estimate or a redirect.
//
// Bounded in-memory cache (5 min) for the live Stripe re-verification so the
// primary Weaver experience does not round-trip Stripe on every page load.
// The entitlement boundary is preserved: every cache entry is established by a
// successful live Stripe check, and data-access ownership is still enforced
// independently by findOwnedWeaverThread.
const stripeCache = new Map<string, { expiresAt: number }>();
const STRIPE_CACHE_TTL_MS = 5 * 60 * 1000;

function cachedStripeEntitled(userId: string): boolean {
  const entry = stripeCache.get(userId);
  return Boolean(entry && entry.expiresAt > Date.now());
}

function setStripeCache(userId: string): void {
  stripeCache.set(userId, { expiresAt: Date.now() + STRIPE_CACHE_TTL_MS });
}

export async function requireCreationPlan(userId: string): Promise<void> {
  if (!userId) throw new PlanAuthorizationError();
  try {
    return await requirePlan(userId);
  } catch (error) {
    if (!(error instanceof PlanAuthorizationError)) throw error;
  }

  // A recent live Stripe verification already established this user's
  // entitlement; skip the network round-trip within the TTL window.
  if (cachedStripeEntitled(userId)) return;

  const price = process.env.STRIPE_EXPERT_PRICE_ID;
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!price || !secret || !supabaseAdmin) throw new PlanAuthorizationError();
  const { data: row, error } = await supabaseAdmin.from('subscriptions')
    .select('clerk_user_id, tier, stripe_status, stripe_subscription_id, stripe_customer_id, stripe_price_id')
    .eq('clerk_user_id', userId).maybeSingle();
  if (error) throw new Error('Subscription service unavailable');
  if (row?.clerk_user_id !== userId || row.tier !== 'pro' || row.stripe_status !== 'active' ||
      !row.stripe_subscription_id || !row.stripe_customer_id || row.stripe_price_id !== price) {
    throw new PlanAuthorizationError();
  }

  // One read only for a matching local Stripe row. Reconcile the checkout's
  // Clerk binding with the live subscription and latest paid billing period.
  const Stripe = (await import('stripe')).default;
  const stripe = new Stripe(secret, { timeout: 5000, maxNetworkRetries: 0 });
  const sessions = await stripe.checkout.sessions.list({
    subscription: row.stripe_subscription_id, limit: 1, expand: ['data.subscription.latest_invoice'],
  });
  const session = sessions.data[0];
  const subscription = session?.subscription;
  if (!session || sessions.has_more || session.mode !== 'subscription' || session.status !== 'complete' ||
      session.payment_status !== 'paid' || session.metadata?.clerkUserId !== userId ||
      session.customer !== row.stripe_customer_id || !subscription || typeof subscription === 'string' ||
      subscription.id !== row.stripe_subscription_id || subscription.customer !== row.stripe_customer_id ||
      subscription.status !== 'active' || subscription.pause_collection ||
      (process.env.VERCEL_ENV === 'production' && !session.livemode)) throw new PlanAuthorizationError();

  const invoice = subscription.latest_invoice;
  const now = Date.now() / 1000;
  if (!invoice || typeof invoice === 'string' || invoice.status !== 'paid' ||
      invoice.customer !== row.stripe_customer_id ||
      !subscription.items.data.some(item => item.price.id === price &&
        item.current_period_start <= now && item.current_period_end > now)) throw new PlanAuthorizationError();

  setStripeCache(userId);
}
