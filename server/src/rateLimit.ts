/**
 * Small in-memory rate limiter for public and expensive API routes.
 * Keyed by authenticated user id when available, otherwise by client IP.
 */

import { NextFunction, Response } from 'express';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  keyPrefix: string;
  message?: string;
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateLimitEntry>();

function cleanup(now: number): void {
  if (buckets.size <= 2000) return;
  for (const [key, entry] of buckets) {
    if (entry.resetAt <= now) buckets.delete(key);
  }
}

export function getClientKey(req: any, prefix: string): string {
  const uid = req?.user?.uid;
  if (typeof uid === 'string' && uid) return `${prefix}:u:${uid}`;
  const ip = String(req?.ip || req?.socket?.remoteAddress || 'unknown');
  return `${prefix}:i:${ip}`;
}

export function createRateLimiter(options: RateLimitOptions) {
  const { windowMs, max, keyPrefix, message } = options;

  return (req: any, res: Response, next: NextFunction) => {
    const now = Date.now();
    cleanup(now);

    const key = getClientKey(req, keyPrefix);
    let entry = buckets.get(key);

    if (!entry || entry.resetAt <= now) {
      entry = { count: 1, resetAt: now + windowMs };
      buckets.set(key, entry);
      return next();
    }

    if (entry.count >= max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        success: false,
        error: 'rate_limited',
        message: message || "Juda ko'p so'rov yuborildi. Iltimos, birozdan so'ng qayta urinib ko'ring.",
      });
    }

    entry.count += 1;
    return next();
  };
}

/** Test helper only: clears all in-memory rate-limit buckets. */
export function resetRateLimitBuckets(): void {
  buckets.clear();
}
