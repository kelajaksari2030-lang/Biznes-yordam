/**
 * Google sign-in flow helpers.
 *
 * - All normal browsers (desktop and mobile): popup first, redirect fallback when popup is blocked/unsupported.
 *   Redirect on mobile returns no result on some browsers, so popup is preferred everywhere.
 * - In-app browsers (Telegram, Instagram, etc.) are blocked in AuthContext before sign-in starts.
 * - Redirect result is processed on app start and the previous app page (hash) is restored.
 * - All Firebase Auth errors are mapped to clear Uzbek messages.
 */

import {
  GoogleAuthProvider,
  browserPopupRedirectResolver,
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  type Auth,
  type UserCredential,
} from 'firebase/auth';

export const POST_LOGIN_RETURN_KEY = 'besto_post_login_return_hash';
export const PENDING_REDIRECT_KEY = 'besto_google_redirect_pending';
const IN_APP_BROWSER_PATTERN = /Instagram|FBAN|FBAV|FB_IAB|FB4A|Messenger|TikTok|Line\/|WhatsApp|Telegram|Snapchat|MicroMessenger|; wv\)|WebView|GSA\//i;
const MOBILE_PATTERN = /Android|iPhone|iPad|iPod|Mobile|SamsungBrowser|Opera Mini|UCBrowser/i;

export type GoogleSignInResult = 'popup' | 'redirect';

export interface GoogleSignInDeps {
  auth: Auth;
  provider: GoogleAuthProvider;
  resolver?: any;
  userAgent?: string;
  onPopupFallback?: () => void;
  rememberReturnPath?: () => void;
  popup?: typeof signInWithPopup;
  redirect?: typeof signInWithRedirect;
}

export interface GoogleRedirectDeps {
  auth: Auth;
  resolver?: any;
  restoreReturnPath?: () => void;
  getRedirect?: typeof getRedirectResult;
}

function currentUserAgent(): string {
  try {
    return typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  } catch {
    return '';
  }
}

export function isInAppBrowser(userAgent: string = currentUserAgent()): boolean {
  return IN_APP_BROWSER_PATTERN.test(userAgent);
}

export function isMobileBrowser(userAgent: string = currentUserAgent()): boolean {
  return MOBILE_PATTERN.test(userAgent);
}

/**
 * Redirect is used only for in-app browsers. Normal mobile browsers use popup first,
 * because redirect sign-in often returns no result on mobile (storage isolation).
 */
export function shouldUseRedirectFlow(userAgent: string = currentUserAgent()): boolean {
  return isInAppBrowser(userAgent);
}

const REDIRECT_FALLBACK_CODES = new Set([
  'auth/popup-blocked',
  'auth/operation-not-supported-in-this-environment',
  'auth/cancelled-popup-request',
  'auth/web-storage-unsupported',
]);

export function isPopupFallbackError(error: any): boolean {
  const code = String(error?.code || '');
  const msg = String(error?.message || '');
  return REDIRECT_FALLBACK_CODES.has(code) || msg.includes('popup-blocked');
}

export function rememberLoginReturnTarget(
  storage: Pick<Storage, 'setItem'> | null = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
  hash: string = typeof window !== 'undefined' ? window.location.hash : ''
): void {
  if (!storage) return;
  try {
    storage.setItem(POST_LOGIN_RETURN_KEY, hash || '');
  } catch {
    // Storage can be blocked in private/in-app browsers; login still works.
  }
}

/** Marks that a redirect sign-in was started, so a silent null result can be reported. */
export function rememberRedirectAttempt(
  storage: Pick<Storage, 'setItem'> | null = typeof sessionStorage !== 'undefined' ? sessionStorage : null
): void {
  if (!storage) return;
  try {
    storage.setItem(PENDING_REDIRECT_KEY, '1');
  } catch {
    // Storage can be blocked; nothing to remember.
  }
}

/** Returns true once if a redirect sign-in was started before leaving the page. */
export function consumeRedirectAttempt(
  storage: Pick<Storage, 'getItem' | 'removeItem'> | null = typeof sessionStorage !== 'undefined' ? sessionStorage : null
): boolean {
  if (!storage) return false;
  try {
    const pending = storage.getItem(PENDING_REDIRECT_KEY) === '1';
    storage.removeItem(PENDING_REDIRECT_KEY);
    return pending;
  } catch {
    return false;
  }
}

export function restoreLoginReturnTarget(
  storage: Pick<Storage, 'getItem' | 'removeItem'> | null = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
  locationLike: { hash: string } | null = typeof window !== 'undefined' ? window.location : null
): boolean {
  if (!storage || !locationLike) return false;
  try {
    const saved = storage.getItem(POST_LOGIN_RETURN_KEY);
    storage.removeItem(POST_LOGIN_RETURN_KEY);
    if (!saved) return false;
    const target = saved.startsWith('#') ? saved : `#${saved}`;
    if (target === '#') return false;
    if (locationLike.hash === target) return false;
    locationLike.hash = target; // fires hashchange, App switches to the saved tab
    return true;
  } catch {
    return false;
  }
}

/**
 * Starts Google sign-in once. Repeated calls while a sign-in is in flight
 * return the same promise and do not start another popup/redirect request.
 */
export function createGoogleSignInCoordinator(deps: GoogleSignInDeps) {
  let inFlight: Promise<GoogleSignInResult> | null = null;

  const run = async (): Promise<GoogleSignInResult> => {
    const popupFn = deps.popup || signInWithPopup;
    const redirectFn = deps.redirect || signInWithRedirect;
    const preferRedirect = shouldUseRedirectFlow(deps.userAgent);

    if (!preferRedirect) {
      try {
        await popupFn(deps.auth, deps.provider, deps.resolver);
        return 'popup';
      } catch (error: any) {
        if (!isPopupFallbackError(error)) throw error;
        if (deps.onPopupFallback) deps.onPopupFallback();
      }
    }

    if (deps.rememberReturnPath) deps.rememberReturnPath();
    rememberRedirectAttempt();
    await redirectFn(deps.auth, deps.provider, deps.resolver);
    return 'redirect';
  };

  return {
    signIn(): Promise<GoogleSignInResult> {
      if (inFlight) return inFlight;
      inFlight = run().finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
    isInFlight(): boolean {
      return inFlight !== null;
    },
  };
}

/** Processes the result after returning from signInWithRedirect. */
export async function completeGoogleRedirectSignIn(
  deps: GoogleRedirectDeps
): Promise<UserCredential | null> {
  const getRedirectFn = deps.getRedirect || getRedirectResult;
  const pending = consumeRedirectAttempt();
  const credential = await getRedirectFn(deps.auth, deps.resolver ?? browserPopupRedirectResolver);
  if (credential && deps.restoreReturnPath) deps.restoreReturnPath();
  if (!credential && pending) {
    const err: any = new Error('Google redirect sign-in returned without a result');
    err.code = 'auth/redirect-no-result';
    throw err;
  }
  return credential;
}

export function mapGoogleAuthError(error: any): string {
  const code = String(error?.code || '');
  const msg = String(error?.message || '');

  if (code === 'auth/popup-closed-by-user' || msg.includes('popup-closed-by-user')) {
    return "Kirish oynasi yopildi. Qaytadan urinib ko'ring.";
  }
  if (code === 'auth/popup-blocked' || msg.includes('popup-blocked')) {
    return "Brauzeringiz pop-up oynasini blokladi. Qayta urinib ko'ring yoki brauzer sozlamalarida pop-up oynalarga ruxsat bering.";
  }
  if (
    code === 'auth/configuration-not-found' ||
    code === 'auth/operation-not-allowed' ||
    msg.includes('operation-not-allowed') ||
    msg.includes('configuration-not-found')
  ) {
    return "Firebase konsolida Google provayderi yoqilmagan. Iltimos, Firebase Console -> Authentication -> Sign-in method bo'limida Google provayderini faollashtiring.";
  }
  if (
    code === 'auth/api-key-not-valid' ||
    code === 'auth/invalid-api-key' ||
    msg.includes('api-key-not-valid') ||
    msg.includes('invalid-api-key')
  ) {
    return "Firebase API kaliti yaroqsiz yoki cheklangan. Iltimos, Firebase Console -> Project settings bo'limidan haqiqiy Web API Key oling.";
  }
  if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain')) {
    const host = typeof window !== 'undefined' ? window.location?.hostname : '';
    return `Ushbu domen${host ? ` (${host})` : ''} Firebase Authorized Domains ro'yxatida mavjud emas. Iltimos, Firebase Console -> Authentication -> Settings bo'limiga domeningizni qo'shing.`;
  }
  if (code === 'auth/network-request-failed' || msg.includes('network-request-failed')) {
    return "Tarmoq ulanishida xatolik yuz berdi. Iltimos, internet ulanishingizni va brauzer blokrovchilarini (AdBlock) tekshiring.";
  }
  if (
    code === 'auth/web-storage-unsupported' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    msg.includes('web-storage-unsupported')
  ) {
    return "Brauzeringiz Google orqali kirish uchun kerakli xotirani bloklayapti. Iltimos, sahifani Chrome yoki Safari brauzerida ochib qayta urinib ko'ring.";
  }
  if (code === 'auth/cancelled-popup-request' || msg.includes('cancelled-popup-request')) {
    return "Kirish jarayoni bekor qilindi. Qaytadan urinib ko'ring.";
  }
  if (code === 'auth/too-many-requests' || msg.includes('too-many-requests')) {
    return "Juda ko'p urinish qilindi. Iltimos, birozdan so'ng qayta urinib ko'ring.";
  }
  if (code === 'auth/invalid-continue-uri' || msg.includes('invalid-continue-uri')) {
    return "Firebase Authentication: continue-uri (qaytish manzili) yaroqsiz yoki Firebase Console -> Authentication -> Settings -> Authorized domains ro'yxatiga kiritilmagan. Iltimos, domenni Authorized domains ro'yxatiga qo'shing.";
  }
  if (code === 'auth/redirect-no-result') {
    return "Google orqali kirish yakunlanmadi. Brauzer cookie va xotirani bloklagan bo'lishi mumkin. Sahifani Chrome yoki Safari brauzerida ochib qayta urinib ko'ring.";
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return "Bu email boshqa kirish usuli bilan ro'yxatdan o'tgan. Iltimos, avvalgi usul bilan kiring.";
  }
  if (code === 'auth/internal-error' || msg.includes('internal-error')) {
    return "Firebase ichki xatosi yuz berdi. Iltimos, birozdan so'ng qayta urinib ko'ring.";
  }
  const fallback = msg || 'Google orqali kirishda xatolik yuz berdi. Iltimos, qaytadan urinib ko\'ring.';
  if (isInAppBrowser()) {
    return `${fallback} Agar Telegram yoki Instagram ichki brauzerida ochgan bo'lsangiz, sahifani Chrome yoki Safari brauzerida ochib qayta urinib ko'ring.`;
  }
  return fallback;
}
