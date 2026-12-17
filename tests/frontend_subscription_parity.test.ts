import {
  resolveActivePaidPlan as resolveFrontendPaidPlan,
  resolveEffectivePlan,
} from '../src/utils/subscriptionAuthorization';
import { resolveActivePaidPlan as resolveServerPaidPlan } from '../server/src/subscriptionAuthorization.js';
import { resolveActivePaidPlan as resolveFunctionPaidPlan } from '../functions/src/subscriptionAuthorization';
import { ADMIN_PLAN, PLANS } from '../src/config/plans';

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

const now = new Date('2026-11-18T12:00:00.000Z');
const future = '2026-11-19T12:00:00.000Z';
const past = '2026-11-17T12:00:00.000Z';
const futureTimestamp = { toDate: () => new Date(future) };

// --- Frontend effective plan rules ---
assert(
  resolveEffectivePlan({ currentPlan: 'pro', subscriptionStatus: 'active', planExpiresAt: future }, { now }).id === 'pro',
  'Active Pro with future expiry resolves to Pro'
);
assert(
  resolveEffectivePlan({ currentPlan: 'ultra', subscriptionStatus: 'active', planExpiresAt: future }, { now }).id === 'ultra',
  'Active Ultra with future expiry resolves to Ultra'
);
assert(
  resolveEffectivePlan({ currentPlan: 'pro', subscriptionStatus: 'active', planExpiresAt: past }, { now }).id === 'free',
  'Active Pro with elapsed expiry resolves to Free'
);
assert(
  resolveEffectivePlan({ currentPlan: 'ultra', subscriptionStatus: 'active', planExpiresAt: null }, { now }).id === 'free',
  'Active Ultra with null expiry resolves to Free'
);
assert(
  resolveEffectivePlan({ currentPlan: 'pro', subscriptionStatus: 'pending', planExpiresAt: future }, { now }).id === 'free',
  'Pending status resolves to Free'
);
assert(
  resolveEffectivePlan({ currentPlan: 'ultra', subscriptionStatus: 'expired', planExpiresAt: future }, { now }).id === 'free',
  'Expired status resolves to Free'
);
assert(
  resolveEffectivePlan({ currentPlan: 'pro', subscriptionStatus: 'none', planExpiresAt: future }, { now }).id === 'free',
  'None status resolves to Free'
);
assert(
  resolveEffectivePlan({ currentPlan: 'pro', subscriptionStatus: 'mystery', planExpiresAt: future }, { now }).id === 'free',
  'Unknown status resolves to Free'
);
assert(
  resolveEffectivePlan({ currentPlan: 'pro', subscriptionStatus: 'active', planExpiresAt: 'not-a-date' }, { now }).id === 'free',
  'Malformed expiry resolves to Free'
);
assert(
  resolveEffectivePlan({ currentPlan: 'pro', subscriptionStatus: 'active', planExpiresAt: now }, { now }).id === 'free',
  'Expiry equal to now resolves to Free'
);
assert(
  resolveEffectivePlan({ currentPlan: 'free', subscriptionStatus: 'active', planExpiresAt: future }, { now }).id === 'free',
  'Free plan resolves to Free'
);
assert(
  resolveEffectivePlan({ currentPlan: 'enterprise', subscriptionStatus: 'active', planExpiresAt: future }, { now }).id === 'free',
  'Unknown plan resolves to Free'
);
assert(
  resolveEffectivePlan({ currentPlan: 'pro', subscriptionStatus: 'active', planExpiresAt: futureTimestamp }, { now }).id === 'pro',
  'Future Firestore Timestamp resolves to Pro'
);
assert(
  resolveEffectivePlan({ currentPlan: 'pro', subscriptionStatus: 'active', planExpiresAt: undefined }, { now }).id === 'free',
  'Missing expiry resolves to Free'
);

// --- Admin simulation rules ---
assert(
  resolveEffectivePlan(null, { isAdmin: true, simulatedTier: 'admin', now }).id === ADMIN_PLAN.id,
  'Admin without simulation keeps unlimited Admin plan'
);
assert(
  resolveEffectivePlan(null, { isAdmin: true, simulatedTier: 'pro', now }).id === PLANS.pro.id,
  'Admin simulation of Pro resolves to Pro'
);
assert(
  resolveEffectivePlan(null, { isAdmin: true, simulatedTier: 'ultra', now }).id === PLANS.ultra.id,
  'Admin simulation of Ultra resolves to Ultra'
);
assert(
  resolveEffectivePlan(null, { isAdmin: true, simulatedTier: 'free', now }).id === PLANS.free.id,
  'Admin simulation of Free resolves to Free'
);
assert(
  resolveEffectivePlan(null, { isAdmin: false, simulatedTier: 'ultra', now }).id === 'free',
  'Non-admin simulatedTier cannot grant Ultra'
);
assert(
  resolveEffectivePlan(
    { currentPlan: 'pro', subscriptionStatus: 'active', planExpiresAt: past },
    { isAdmin: false, simulatedTier: 'pro', now }
  ).id === 'free',
  'Non-admin simulatedTier is ignored and expired Pro stays Free'
);

// --- Parity with server and Cloud Functions ---
const cases: Array<[unknown, unknown, unknown]> = [
  ['pro', 'active', future],
  ['ultra', 'active', future],
  ['pro', 'active', past],
  ['ultra', 'active', null],
  ['pro', 'pending', future],
  ['pro', 'expired', future],
  ['pro', 'none', future],
  ['pro', 'unknown', future],
  ['pro', 'active', 'not-a-date'],
  ['pro', 'active', now],
  ['free', 'active', future],
  ['mystery', 'active', future],
  ['pro', 'active', futureTimestamp],
  ['pro', 'active', undefined],
];

for (const [plan, status, expiry] of cases) {
  const frontend = resolveFrontendPaidPlan(plan, status, expiry, now);
  const server = resolveServerPaidPlan(plan, status, expiry, now);
  const cloudFunction = resolveFunctionPaidPlan(plan, status, expiry, now);
  assert(
    frontend === server && server === cloudFunction,
    `Parity frontend/server/functions for ${String(plan)}/${String(status)}/${String(expiry)}`
  );
}
