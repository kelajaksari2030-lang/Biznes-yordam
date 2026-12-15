/**
 * Centralized server-side admin authorization.
 *
 * Admin access is granted only by the server-assigned Firebase custom claim
 * `admin: true`. Email and client-editable profile fields are never
 * authorization sources.
 */
export function isAdminUser(hasAdminClaim = false): boolean {
  return hasAdminClaim === true;
}
