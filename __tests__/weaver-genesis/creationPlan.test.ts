import { requireCreationPlan, PlanAuthorizationError } from '@/lib/security/creationPlan';
import { hasUnlimitedUsageAccess } from '@/lib/credits';
import { supabaseAdmin } from '@/lib/supabaseClient';

const mockList = jest.fn();
jest.mock('stripe', () => ({
  __esModule: true, default: jest.fn(() => ({ checkout: { sessions: { list: mockList } } })),
}));
jest.mock('@/lib/credits', () => ({ hasUnlimitedUsageAccess: jest.fn() }));
jest.mock('@/lib/supabaseClient', () => ({ supabaseAdmin: { from: jest.fn() } }));
jest.mock('@/lib/security/apiAuth', () => ({ AuthenticationError: class extends Error {} }));

const env = process.env;
const plan = hasUnlimitedUsageAccess as jest.Mock;
const from = supabaseAdmin!.from as jest.Mock;
const row = {
  clerk_user_id: 'owner', tier: 'pro', stripe_status: 'active', stripe_subscription_id: 'sub',
  stripe_customer_id: 'customer', stripe_price_id: 'price', current_period_end: '2099-01-01',
};
function local(data: unknown) {
  from.mockReturnValue({ select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data }) });
}
const item = { price: { id: 'price' }, current_period_start: 1, current_period_end: 4102444800 };
const invoice = { status: 'paid', customer: 'customer' };
const subscription = { id: 'sub', customer: 'customer', status: 'active', latest_invoice: invoice, items: { data: [item] } };
const checkout = { metadata: { clerkUserId: 'owner' }, mode: 'subscription', payment_status: 'paid',
  status: 'complete', customer: 'customer', subscription, livemode: true };

beforeEach(() => {
  process.env = { ...env, STRIPE_SECRET_KEY: 'fixture', STRIPE_EXPERT_PRICE_ID: 'price', VERCEL_ENV: 'production' };
  jest.clearAllMocks();
  plan.mockResolvedValue(false);
  local(row);
  mockList.mockResolvedValue({ data: [checkout], has_more: false });
});
afterEach(() => { process.env = env; });

test('existing authorized plans need no provider round trip', async () => {
  plan.mockResolvedValue(true);
  await expect(requireCreationPlan('owner')).resolves.toBeUndefined();
  expect(from).not.toHaveBeenCalled();
  expect(mockList).not.toHaveBeenCalled();
});

test('reconcile only the paid Stripe subscription associated with this account', async () => {
  await expect(requireCreationPlan('owner')).resolves.toBeUndefined();
  expect(mockList).toHaveBeenCalledWith({
    subscription: 'sub', limit: 1, expand: ['data.subscription.latest_invoice'],
  });
  expect(mockList).toHaveBeenCalledTimes(1);
});

test.each([null, { ...row, tier: 'free' }, { ...row, stripe_status: 'canceled' },
  { ...row, stripe_price_id: 'different' }, { ...row, clerk_user_id: 'other' }])(
  'unverified local record %# cannot start a Stripe lookup', async record => {
    local(record);
    await expect(requireCreationPlan('owner')).rejects.toBeInstanceOf(PlanAuthorizationError);
    expect(mockList).not.toHaveBeenCalled();
  });

test.each([
  { payment_status: 'unpaid' }, { livemode: false }, { metadata: { clerkUserId: 'other' } },
  { subscription: 'sub' }, { subscription: { ...subscription, customer: 'other' } },
  { subscription: { ...subscription, status: 'past_due' } },
  { subscription: { ...subscription, latest_invoice: { ...invoice, status: 'open' } } },
  { subscription: { ...subscription, items: { data: [{ ...item, price: { id: 'other' } }] } } },
  { subscription: { ...subscription, items: { data: [{ ...item, current_period_end: 2 }] } } },
])('provider mismatch %# fails even with a future local date', async change => {
  mockList.mockResolvedValue({ data: [{ ...checkout, ...change }], has_more: false });
  await expect(requireCreationPlan('owner')).rejects.toBeInstanceOf(PlanAuthorizationError);
});

test('a provider outage cannot unlock the feature', async () => {
  mockList.mockRejectedValue(new Error('offline'));
  await expect(requireCreationPlan('owner')).rejects.toThrow('offline');
});
