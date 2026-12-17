import { resolveActivePaidPlan } from '../server/src/subscriptionAuthorization.js';
import { resolveActivePaidPlan as resolveCloudFunctionPaidPlan } from '../functions/src/subscriptionAuthorization';
import {
  PLAN_DAILY_LIMITS,
  QuotaStore,
  QuotaStoreTransaction,
  reserveAiQuota,
} from '../server/src/quotaService.js';

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

const now = new Date('2026-11-18T12:00:00.000Z');
const future = '2026-11-19T12:00:00.000Z';
const past = '2026-11-17T12:00:00.000Z';

assert(resolveActivePaidPlan('pro', 'active', future, now) === 'pro', 'Active Pro with future ISO expiry is allowed');
assert(resolveActivePaidPlan('ultra', 'active', new Date(future), now) === 'ultra', 'Active Ultra with future Date expiry is allowed');
assert(resolveActivePaidPlan('pro', 'active', past, now) === null, 'Expired paid plan falls back to Free');
assert(resolveActivePaidPlan('pro', 'expired', future, now) === null, 'Expired status cannot retain paid access');
assert(resolveActivePaidPlan('pro', 'active', null, now) === null, 'Missing expiry fails closed');
assert(resolveActivePaidPlan('ultra', 'active', 'not-a-date', now) === null, 'Malformed expiry fails closed');
assert(resolveActivePaidPlan('free', 'active', future, now) === null, 'Free plan never resolves as paid');
assert(resolveActivePaidPlan('pro', 'active', now, now) === null, 'Expiry at current instant is expired');

assert(resolveCloudFunctionPaidPlan('pro', 'active', future, now) === 'pro', 'Cloud Functions fallback allows active Pro with future expiry');
assert(resolveCloudFunctionPaidPlan('ultra', 'active', past, now) === null, 'Cloud Functions fallback rejects expired Ultra');
assert(resolveCloudFunctionPaidPlan('pro', 'active', null, now) === null, 'Cloud Functions fallback rejects missing expiry');

// --- Production quotaService tests (reserveAiQuota) ---
class TestQuotaStore implements QuotaStore {
  users = new Map<string, {
    email?: string;
    currentPlan?: string;
    subscriptionStatus?: string;
    planExpiresAt?: unknown;
  }>();
  usage = new Map<string, { adCount?: number }>();

  async runTransaction<T>(fn: (tx: QuotaStoreTransaction) => Promise<T>): Promise<T> {
    const tx: QuotaStoreTransaction = {
      getUserProfile: async (userId) => {
        const p = this.users.get(userId);
        return p ? { ...p } : null;
      },
      getUsage: async (userId, dateKey) => {
        const u = this.usage.get(`${userId}/${dateKey}`);
        return u ? { ...u } : null;
      },
      setUsage: async (userId, dateKey, adCount) => {
        this.usage.set(`${userId}/${dateKey}`, { adCount });
      },
      updateUsage: async (userId, dateKey, adCount) => {
        this.usage.set(`${userId}/${dateKey}`, { adCount });
      },
    };
    return fn(tx);
  }
}

async function quotaFor(
  profile: {
    currentPlan?: string;
    subscriptionStatus?: string;
    planExpiresAt?: unknown;
  } | undefined,
  opts?: { admin?: boolean; simulatedTier?: string }
) {
  const store = new TestQuotaStore();
  const uid = 'u1';
  if (profile) store.users.set(uid, profile);
  return reserveAiQuota(uid, opts?.simulatedTier, store, now, { admin: opts?.admin });
}

async function runProductionQuotaTests() {
  const activePro = await quotaFor({ currentPlan: 'pro', subscriptionStatus: 'active', planExpiresAt: future });
  assert(
    activePro.plan === 'pro' && activePro.dailyLimit === PLAN_DAILY_LIMITS.pro && activePro.dailyLimit === 50,
    'quotaService: Active Pro gets Pro limit (50)'
  );

  const activeUltra = await quotaFor({ currentPlan: 'ultra', subscriptionStatus: 'active', planExpiresAt: future });
  assert(
    activeUltra.plan === 'ultra' && activeUltra.dailyLimit === PLAN_DAILY_LIMITS.ultra && activeUltra.dailyLimit === 200,
    'quotaService: Active Ultra gets Ultra limit (200)'
  );

  const expiredPro = await quotaFor({ currentPlan: 'pro', subscriptionStatus: 'active', planExpiresAt: past });
  assert(
    expiredPro.plan === 'free' && expiredPro.dailyLimit === 5,
    'quotaService: Expired Pro (past expiry, status active) gets Free limit (5)'
  );

  for (const status of ['pending', 'cancelled', 'expired']) {
    const res = await quotaFor({ currentPlan: 'ultra', subscriptionStatus: status, planExpiresAt: future });
    assert(
      res.plan === 'free' && res.dailyLimit === 5,
      `quotaService: Ultra with status "${status}" gets Free limit (5)`
    );
  }

  const noStatus = await quotaFor({ currentPlan: 'pro', planExpiresAt: future });
  assert(
    noStatus.plan === 'free' && noStatus.dailyLimit === 5,
    'quotaService: Pro without subscriptionStatus gets Free limit (5)'
  );

  const noExpiry = await quotaFor({ currentPlan: 'pro', subscriptionStatus: 'active' });
  assert(
    noExpiry.plan === 'free' && noExpiry.dailyLimit === 5,
    'quotaService: Pro without planExpiresAt gets Free limit (5)'
  );

  const freePlan = await quotaFor({ currentPlan: 'free', subscriptionStatus: 'active', planExpiresAt: future });
  assert(
    freePlan.plan === 'free' && freePlan.dailyLimit === 5,
    'quotaService: Free plan keeps Free limit (5)'
  );

  const adminNoProfile = await quotaFor(undefined, { admin: true });
  assert(
    adminNoProfile.plan === 'ultra' && adminNoProfile.dailyLimit === 999999,
    'quotaService: Admin claim keeps unlimited quota without profile'
  );

  const adminExpiredProfile = await quotaFor(
    { currentPlan: 'pro', subscriptionStatus: 'active', planExpiresAt: past },
    { admin: true }
  );
  assert(
    adminExpiredProfile.plan === 'ultra' && adminExpiredProfile.dailyLimit === 999999,
    'quotaService: Admin claim keeps unlimited quota even with expired profile'
  );

  const adminSimulatedPro = await quotaFor(undefined, { admin: true, simulatedTier: 'pro' });
  assert(
    adminSimulatedPro.plan === 'pro' && adminSimulatedPro.dailyLimit === 50,
    'quotaService: Admin simulated Pro tier keeps Pro limit (50)'
  );

  const spoofed = await quotaFor(
    { currentPlan: 'pro', subscriptionStatus: 'active', planExpiresAt: past },
    { simulatedTier: 'ultra' }
  );
  assert(
    spoofed.plan === 'free' && spoofed.dailyLimit === 5,
    'quotaService: Non-admin simulatedTier is ignored and expired Pro stays Free'
  );
}

await runProductionQuotaTests();
