/**
 * BiznesYordam - LEGACY test-only quota fixture.
 *
 * NOT used in production. Only tests/quota.test.ts imports this file.
 * Production quota logic lives in server/src/quotaService.ts (Express) and
 * functions/src/index.ts (Cloud Functions). Both use resolveActivePaidPlan
 * with fail-closed expiry checks; this fixture does not and must not be
 * wired into any API, Cloud Function, or frontend path.
 */

import { AdFormData } from '../types';
import { generateAdText } from '../data/adTemplates';

export const TIMEZONE = 'Asia/Tashkent';

export const PLAN_DAILY_LIMITS: Record<'free' | 'pro' | 'ultra', number> = {
  free: 5,
  pro: 50,
  ultra: 200,
};

export type PlanType = 'free' | 'pro' | 'ultra';

export class QuotaError extends Error {
  code: 'unauthenticated' | 'resource-exhausted' | 'invalid-argument' | 'internal';
  status: number;
  details?: {
    currentCount?: number;
    dailyLimit?: number;
    remaining?: number;
    plan?: PlanType;
    date?: string;
  };

  constructor(
    code: 'unauthenticated' | 'resource-exhausted' | 'invalid-argument' | 'internal',
    message: string,
    details?: {
      currentCount?: number;
      dailyLimit?: number;
      remaining?: number;
      plan?: PlanType;
      date?: string;
    }
  ) {
    super(message);
    this.name = 'QuotaError';
    this.code = code;
    this.status = code === 'unauthenticated' ? 401 : code === 'resource-exhausted' ? 429 : 400;
    this.details = details;
  }
}

/**
 * Derives the project-local calendar date in Asia/Tashkent (UTC+5) as YYYY-MM-DD.
 */
export function getTashkentDateKey(date: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date);
}

export interface QuotaEnforcementSuccess {
  adText: string;
  adCount: number;
  dailyLimit: number;
  remaining: number;
  plan: PlanType;
  date: string;
}

/**
 * Generic interface for transactional key-value or document store.
 * Used only by the in-memory test simulator in tests/quota.test.ts.
 */
export interface TransactionalStore {
  runTransaction<T>(updateFunction: (transaction: StoreTransaction) => Promise<T>): Promise<T>;
}

export interface StoreTransaction {
  getUserProfile(userId: string): Promise<{ currentPlan?: string; subscriptionStatus?: string; email?: string | null } | null>;
  getDailyUsage(userId: string, dateKey: string): Promise<{ adCount?: number } | null>;
  incrementDailyUsage(
    userId: string,
    dateKey: string,
    newCount: number,
    exists: boolean
  ): Promise<void>;
}

/**
 * Validates and sanitizes incoming AdFormData
 */
export function validateAdFormData(data: any): AdFormData {
  if (!data || typeof data !== 'object') {
    throw new QuotaError('invalid-argument', "Reklama ma'lumotlari kiritilishi shart.");
  }

  const productName = String(data.productName || '').trim();
  if (!productName) {
    throw new QuotaError('invalid-argument', "Mahsulot yoki xizmat nomi ko'rsatilishi shart.");
  }

  const platform = data.platform === 'instagram' ? 'instagram' : 'telegram';
  const tone = ['friendly', 'formal', 'short', 'urgent'].includes(data.tone) ? data.tone : 'friendly';
  const variant = ['classic', 'discount', 'problem_solution', 'social_proof'].includes(data.variant)
    ? data.variant
    : 'classic';

  return {
    productName,
    targetAudience: String(data.targetAudience || '').trim(),
    keyBenefits: String(data.keyBenefits || '').trim(),
    platform,
    tone,
    variant,
    specialOffer: String(data.specialOffer || '').trim(),
    contactInfo: String(data.contactInfo || '').trim(),
  };
}

/**
 * Legacy quota test fixture. Not called by production server or functions.
 * Kept only for the tests in tests/quota.test.ts.
 */
export async function executeQuotaEnforcedAdGeneration(
  store: TransactionalStore,
  userId: string | undefined | null,
  rawFormData: any,
  now: Date = new Date(),
  isAdminClaim = false
): Promise<QuotaEnforcementSuccess> {
  // 1. Mandatory Authentication Check
  if (!userId || typeof userId !== 'string' || userId.trim() === '') {
    throw new QuotaError(
      'unauthenticated',
      "Foydalanuvchi tizimga kirmagan. Reklama yaratish uchun Google orqali tizimga kirish talab etiladi."
    );
  }

  // 2. Validate input parameters
  const formData = validateAdFormData(rawFormData);
  const dateKey = getTashkentDateKey(now);

  // 3. Execute atomic transaction
  const quotaResult = await store.runTransaction(async (transaction) => {
    // A. Read user profile from authoritative Firestore collection (/users/{uid})
    const userDoc = await transaction.getUserProfile(userId);
    
    // Default strictly to 'free'. Never trust client inputs for standard users.
    let userPlan: PlanType = 'free';
    let limit = PLAN_DAILY_LIMITS.free;
    let targetUsageDateKey = dateKey;

    // Admin rights come only from the verified token custom claim, never from profile data.
    const isAdmin = isAdminClaim === true;
    const requestedSimulatedTier = rawFormData?.simulatedTier;

    if (isAdmin && ['free', 'pro', 'ultra'].includes(requestedSimulatedTier)) {
      // Verified Admin simulation mode: use isolated simulated usage counter so real admin quota remains pristine
      userPlan = requestedSimulatedTier as PlanType;
      limit = PLAN_DAILY_LIMITS[userPlan];
      targetUsageDateKey = `simulated_${requestedSimulatedTier}_${dateKey}`;
    } else if (isAdmin) {
      // Real Admin mode: unlimited quota
      userPlan = 'ultra';
      limit = 999999;
    } else if (userDoc?.currentPlan === 'pro' || userDoc?.currentPlan === 'ultra') {
      // Standard user: read strictly from Firestore profile
      if (userDoc.subscriptionStatus !== 'expired') {
        userPlan = userDoc.currentPlan;
        limit = PLAN_DAILY_LIMITS[userPlan];
      }
    }

    // B. Read usage document (/users/{uid}/usage/{targetUsageDateKey})
    const usageDoc = await transaction.getDailyUsage(userId, targetUsageDateKey);
    const currentCount = usageDoc?.adCount ?? 0;

    // C. Atomic quota limit gate
    if (currentCount >= limit) {
      throw new QuotaError(
        'resource-exhausted',
        `Bugun uchun belgilangan kunlik ${limit} ta reklama limiti to'ldi (${userPlan.toUpperCase()} tarifi). Ertaga Toshkent vaqti bilan 00:00 da yangilanadi.`,
        {
          currentCount,
          dailyLimit: limit,
          remaining: 0,
          plan: userPlan,
          date: targetUsageDateKey,
        }
      );
    }

    // D. Increment usage count atomically for targetUsageDateKey
    const newCount = currentCount + 1;
    await transaction.incrementDailyUsage(userId, targetUsageDateKey, newCount, !!usageDoc);

    return {
      adCount: newCount,
      dailyLimit: limit,
      remaining: Math.max(0, limit - newCount),
      plan: userPlan,
      date: dateKey,
    };
  });

  // 4. Deterministic ad generation execution on backend
  const adText = generateAdText(formData);

  return {
    adText,
    ...quotaResult,
  };
}
