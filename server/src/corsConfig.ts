/**
 * CORS origin parsing and validation.
 *
 * Rules:
 * - Only explicit http/https origins are accepted.
 * - Wildcard '*' is never accepted, in any environment.
 * - Localhost / loopback origins are dropped in production.
 * - When CORS_ORIGIN is missing, malformed, or contains no usable origin,
 *   a safe explicit default list is used (never a wildcard).
 * - When CORS_ORIGIN is set and valid, it replaces the default list.
 */

export const DEFAULT_PRODUCTION_CORS_ORIGIN = 'https://biznes-yordam.aslamboy927.workers.dev';

const LOCAL_DEV_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'];

function isLocalhostHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

export function normalizeCorsOrigin(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '*') return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  if (parsed.username || parsed.password) return '';
  // Keep the exact origin only (no path, query, fragment, or trailing slash).
  return parsed.origin;
}

export function isProductionEnv(nodeEnv: string | undefined): boolean {
  return (nodeEnv || '').trim().toLowerCase() === 'production';
}

export function parseCorsOrigins(rawValue: string | undefined, nodeEnv: string | undefined): string[] {
  const production = isProductionEnv(nodeEnv);
  const raw = (rawValue || '').trim();

  const defaults = production
    ? [DEFAULT_PRODUCTION_CORS_ORIGIN]
    : [DEFAULT_PRODUCTION_CORS_ORIGIN, ...LOCAL_DEV_ORIGINS];

  if (!raw) {
    return defaults;
  }

  const parsed: string[] = [];
  let sawWildcard = false;
  for (const part of raw.split(',')) {
    const partTrimmed = part.trim();
    if (partTrimmed === '*') {
      sawWildcard = true;
      continue;
    }
    const origin = normalizeCorsOrigin(partTrimmed);
    if (!origin) continue;
    if (production) {
      try {
        if (isLocalhostHostname(new URL(origin).hostname)) continue;
      } catch {
        continue;
      }
    }
    if (!parsed.includes(origin)) parsed.push(origin);
  }

  if (sawWildcard) {
    console.warn('[CORS] Wildcard "*" in CORS_ORIGIN is not allowed and was ignored.');
  }

  // Safe fallback: never leave the allow-list empty and never allow '*'.
  return parsed.length > 0 ? parsed : defaults;
}
