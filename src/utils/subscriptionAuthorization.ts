/**
 * BiznesYordam - Frontend Subscription Authorization
 * Mirrors server/src/subscriptionAuthorization.ts so the UI only shows paid
 * entitlements the backend will also allow.
 *
 * This is a presentation helper only. The backend remains the single source
 * of truth for authorization and quota enforcement.
 */

import { ADMIN_PLAN, PLANS, PlanEntitlements, SimulatedTier } from '../config/plans';

export type PaidPlan = 'pro' | 'ultra';

function toExpiryDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  if (value && typeof value === 'object' && 'toDate' in value) {
    const toDate = (value as { toDate?: unknown }).toDate;
    if (typeof toDate === 'function') {
      const parsed = toDate.call(value);
      if (parsed instanceof Date && !Number.isNaN(parsed.getTime())) return parsed;
    }
  }

  return null;
}

/**
 * Paid access is valid only while plan is pro/ultra, status is active, and a
 * valid expiry is strictly after now. Missing, null, malformed, or elapsed
 * expiry values fail closed to Free.
 */
export function resolveActivePaidPlan(
  plan: unknown,
  subscriptionStatus: unknown,
  planExpiresAt: unknown,
  now: Date = new Date()
): PaidPlan | null {
  if (plan !== 'pro' && plan !== 'ultra') return null;
  if (subscriptionStatus !== 'active') return null;

  const expiry = toExpiryDate(planExpiresAt);
  if (!expiry || expiry.getTime() <= now.getTime()) return null;

  return plan;
}

export interface SubscriptionProfileLike {
  currentPlan?: unknown;
  subscriptionStatus?: unknown;
  planExpiresAt?: unknown;
}

export interface EffectivePlanOptions {
  isAdmin?: boolean;
  simulatedTier?: SimulatedTier;
  now?: Date;
}

/**
 * Derives the effective plan shown in the UI.
 * - Verified admin keeps unlimited access and may simulate free/pro/ultra.
 * - Non-admin users never get paid access from simulatedTier.
 */
export function resolveEffectivePlan(
  profile: SubscriptionProfileLike | null | undefined,
  options: EffectivePlanOptions = {}
): PlanEntitlements {
  const { isAdmin = false, simulatedTier = 'admin', now = new Date() } = options;

  if (isAdmin) {
    if (simulatedTier !== 'admin' && PLANS[simulatedTier]) {
      return PLANS[simulatedTier];
    }
    return ADMIN_PLAN;
  }

  const activePaidPlan = resolveActivePaidPlan(
    profile?.currentPlan,
    profile?.subscriptionStatus,
    profile?.planExpiresAt,
    now
  );

  return activePaidPlan ? PLANS[activePaidPlan] : PLANS.free;
}
