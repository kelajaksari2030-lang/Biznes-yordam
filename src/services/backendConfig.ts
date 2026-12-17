/**
 * Shared backend URL resolution for all frontend -> Express API calls.
 *
 * In production the URL must come from VITE_BACKEND_API_URL at build time.
 * On localhost we fall back to the local backend (http://localhost:10000).
 * No production URL is hardcoded or guessed here.
 */

export const BACKEND_URL_NOT_CONFIGURED_MESSAGE =
  "Backend server manzili sozlanmagan. Iltimos, administratorga murojaat qiling yoki keyinroq qayta urinib ko'ring.";

/**
 * Validates and normalizes a configured backend base URL.
 * Returns '' for empty values, placeholders, or malformed URLs.
 */
export function normalizeBackendBaseUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (lower === 'undefined' || lower === 'null') return '';
  // Reject example placeholders that must never be used at runtime.
  if (
    lower.includes('your-') ||
    lower.includes('sizning') ||
    lower.includes('example.com') ||
    lower.includes('replace-me')
  ) {
    return '';
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return '';
  }
  // Keep only the origin (plus any base path is not expected for this API).
  return parsed.origin;
}

/** Reads the build-time VITE_BACKEND_API_URL safely. */
export function getConfiguredBackendUrl(): string {
  try {
    const raw = (import.meta as any)?.env?.VITE_BACKEND_API_URL;
    return normalizeBackendBaseUrl(raw);
  } catch {
    return '';
  }
}

/**
 * Resolves the backend base URL:
 * 1. VITE_BACKEND_API_URL if valid
 * 2. http://localhost:10000 only when the page runs on localhost/127.0.0.1
 * 3. '' in production when not configured (callers must show a clear error)
 */
export function resolveBackendBaseUrl(configuredUrl: string = getConfiguredBackendUrl()): string {
  const normalized = normalizeBackendBaseUrl(configuredUrl);
  if (normalized) return normalized;

  if (typeof window !== 'undefined') {
    const host = window.location?.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return 'http://localhost:10000';
    }
  }
  return '';
}
