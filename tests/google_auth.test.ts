/**
 * BiznesYordam - Google Authentication Flow Tests
 *
 * Covers popup and redirect selection, fallback, redirect result,
 * duplicate-click protection, error messages and return-page restore.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  POST_LOGIN_RETURN_KEY,
  completeGoogleRedirectSignIn,
  createGoogleSignInCoordinator,
  isInAppBrowser,
  isMobileBrowser,
  isPopupFallbackError,
  mapGoogleAuthError,
  rememberLoginReturnTarget,
  restoreLoginReturnTarget,
  shouldUseRedirectFlow,
} from '../src/services/googleAuth';

const DESKTOP_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const INSTAGRAM_ANDROID =
  'Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 Instagram 320.0.0.32.105';
const INSTAGRAM_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 320.0.0.32.105';

let passed = 0;
function pass(name: string) {
  passed += 1;
  console.log(`✅ PASS: ${name}`);
}

async function main() {
  const fakeAuth = { name: 'auth' } as any;
  const fakeProvider = { providerId: 'google.com' } as any;
  const fakeResolver = { name: 'resolver' } as any;

  // 1. Desktop Chrome popup login
  {
    let popupCalls = 0;
    let redirectCalls = 0;
    const coordinator = createGoogleSignInCoordinator({
      auth: fakeAuth,
      provider: fakeProvider,
      resolver: fakeResolver,
      userAgent: DESKTOP_CHROME,
      popup: (async () => {
        popupCalls += 1;
        return { user: { uid: 'desktop-user' } } as any;
      }) as any,
      redirect: (async () => {
        redirectCalls += 1;
      }) as any,
    });
    assert.equal(shouldUseRedirectFlow(DESKTOP_CHROME), false);
    const result = await coordinator.signIn();
    assert.equal(result, 'popup');
    assert.equal(popupCalls, 1);
    assert.equal(redirectCalls, 0);
  }
  pass('Desktop Chrome popup login');

  // 2. Android Chrome tries popup first and stores return page on redirect fallback
  {
    let popupCalls = 0;
    let redirectCalls = 0;
    let remembered = 0;
    const coordinator = createGoogleSignInCoordinator({
      auth: fakeAuth,
      provider: fakeProvider,
      resolver: fakeResolver,
      userAgent: ANDROID_CHROME,
      rememberReturnPath: () => {
        remembered += 1;
      },
      popup: (async () => {
        popupCalls += 1;
        return {} as any;
      }) as any,
      redirect: (async () => {
        redirectCalls += 1;
      }) as any,
    });
    assert.equal(isMobileBrowser(ANDROID_CHROME), true);
    assert.equal(shouldUseRedirectFlow(ANDROID_CHROME), false);
    const result = await coordinator.signIn();
    assert.equal(result, 'popup');
    assert.equal(popupCalls, 1);
    assert.equal(redirectCalls, 0);
    assert.equal(remembered, 0);

    // When the mobile popup is blocked, redirect fallback still remembers the return page
    const fallbackCoordinator = createGoogleSignInCoordinator({
      auth: fakeAuth,
      provider: fakeProvider,
      resolver: fakeResolver,
      userAgent: ANDROID_CHROME,
      rememberReturnPath: () => {
        remembered += 1;
      },
      popup: (async () => {
        const err: any = new Error('Popup blocked');
        err.code = 'auth/popup-blocked';
        throw err;
      }) as any,
      redirect: (async () => {
        redirectCalls += 1;
      }) as any,
    });
    const fallbackResult = await fallbackCoordinator.signIn();
    assert.equal(fallbackResult, 'redirect');
    assert.equal(redirectCalls, 1);
    assert.equal(remembered, 1);
  }
  pass('Android Chrome login via popup with redirect fallback');

  // 3. Instagram in-app browser detected and uses redirect
  {
    assert.equal(isInAppBrowser(INSTAGRAM_ANDROID), true);
    assert.equal(isInAppBrowser(INSTAGRAM_IOS), true);
    assert.equal(isInAppBrowser(DESKTOP_CHROME), false);
    assert.equal(
      isInAppBrowser(
        'Mozilla/5.0 (Linux; Android 13; SM-G991B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36'
      ),
      true
    );
    assert.equal(shouldUseRedirectFlow(INSTAGRAM_ANDROID), true);

    let popupCalls = 0;
    let redirectCalls = 0;
    const coordinator = createGoogleSignInCoordinator({
      auth: fakeAuth,
      provider: fakeProvider,
      resolver: fakeResolver,
      userAgent: INSTAGRAM_IOS,
      popup: (async () => {
        popupCalls += 1;
        return {} as any;
      }) as any,
      redirect: (async () => {
        redirectCalls += 1;
      }) as any,
    });
    const result = await coordinator.signIn();
    assert.equal(result, 'redirect');
    assert.equal(popupCalls, 0);
    assert.equal(redirectCalls, 1);
  }
  pass('Instagram in-app browser uses redirect');

  // 4. Popup blocked -> redirect fallback
  {
    let popupCalls = 0;
    let redirectCalls = 0;
    let remembered = 0;
    const coordinator = createGoogleSignInCoordinator({
      auth: fakeAuth,
      provider: fakeProvider,
      resolver: fakeResolver,
      userAgent: DESKTOP_CHROME,
      rememberReturnPath: () => {
        remembered += 1;
      },
      popup: (async () => {
        popupCalls += 1;
        const err: any = new Error('Popup blocked');
        err.code = 'auth/popup-blocked';
        throw err;
      }) as any,
      redirect: (async () => {
        redirectCalls += 1;
      }) as any,
    });
    assert.equal(isPopupFallbackError({ code: 'auth/popup-blocked' }), true);
    const result = await coordinator.signIn();
    assert.equal(result, 'redirect');
    assert.equal(popupCalls, 1);
    assert.equal(redirectCalls, 1);
    assert.equal(remembered, 1);
  }
  pass('Popup blocked falls back to redirect');

  // 5. User-closed popup does not silently redirect
  {
    let redirectCalls = 0;
    const coordinator = createGoogleSignInCoordinator({
      auth: fakeAuth,
      provider: fakeProvider,
      resolver: fakeResolver,
      userAgent: DESKTOP_CHROME,
      popup: (async () => {
        const err: any = new Error('Popup closed');
        err.code = 'auth/popup-closed-by-user';
        throw err;
      }) as any,
      redirect: (async () => {
        redirectCalls += 1;
      }) as any,
    });
    await assert.rejects(() => coordinator.signIn(), /Popup closed/);
    assert.equal(redirectCalls, 0);
  }
  pass('User-closed popup does not trigger redirect');

  // 6. Redirect result restores login and previous page
  {
    let restored = 0;
    const cred = { user: { uid: 'redirect-user' } } as any;
    const result = await completeGoogleRedirectSignIn({
      auth: fakeAuth,
      resolver: fakeResolver,
      restoreReturnPath: () => {
        restored += 1;
      },
      getRedirect: (async () => cred) as any,
    });
    assert.equal(result?.user.uid, 'redirect-user');
    assert.equal(restored, 1);

    let restoredOnNull = 0;
    const nullResult = await completeGoogleRedirectSignIn({
      auth: fakeAuth,
      resolver: fakeResolver,
      restoreReturnPath: () => {
        restoredOnNull += 1;
      },
      getRedirect: (async () => null) as any,
    });
    assert.equal(nullResult, null);
    assert.equal(restoredOnNull, 0);
  }
  pass('Redirect result restores login and return page');

  // 7. Return page hash helper
  {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    };
    const loc = { hash: '' };
    rememberLoginReturnTarget(storage, '#ad-lab');
    assert.equal(map.get(POST_LOGIN_RETURN_KEY), '#ad-lab');
    assert.equal(restoreLoginReturnTarget(storage, loc), true);
    assert.equal(loc.hash, '#ad-lab');
    assert.equal(map.has(POST_LOGIN_RETURN_KEY), false);
    assert.equal(restoreLoginReturnTarget(storage, loc), false);
  }
  pass('Login returns to previous app page');

  // 8. Repeated login clicks are de-duplicated
  {
    let popupCalls = 0;
    let resolvePopup!: (v: any) => void;
    const popupPromise = new Promise((resolve) => {
      resolvePopup = resolve;
    });
    const coordinator = createGoogleSignInCoordinator({
      auth: fakeAuth,
      provider: fakeProvider,
      resolver: fakeResolver,
      userAgent: DESKTOP_CHROME,
      popup: (() => {
        popupCalls += 1;
        return popupPromise;
      }) as any,
    });
    const first = coordinator.signIn();
    const second = coordinator.signIn();
    const third = coordinator.signIn();
    assert.equal(first, second);
    assert.equal(second, third);
    assert.equal(coordinator.isInFlight(), true);
    assert.equal(popupCalls, 1);
    resolvePopup({} as any);
    await first;
    assert.equal(coordinator.isInFlight(), false);
  }
  pass('Repeated login clicks are protected');

  // 8b. After completion next call can start a new popup
  {
    let popupCalls = 0;
    const coordinator = createGoogleSignInCoordinator({
      auth: fakeAuth,
      provider: fakeProvider,
      resolver: fakeResolver,
      userAgent: DESKTOP_CHROME,
      popup: (async () => {
        popupCalls += 1;
        return {} as any;
      }) as any,
    });
    await coordinator.signIn();
    await coordinator.signIn();
    assert.equal(popupCalls, 2);
  }
  pass('New login attempt allowed after previous completes');

  // 9. Google provider errors
  {
    const disabled = mapGoogleAuthError({ code: 'auth/operation-not-allowed' });
    assert.match(disabled, /Google provayderi yoqilmagan/);
    assert.match(disabled, /Sign-in method/);
    const configMissing = mapGoogleAuthError({ code: 'auth/configuration-not-found' });
    assert.match(configMissing, /Google provayderi yoqilmagan/);
    const badKey = mapGoogleAuthError({ code: 'auth/api-key-not-valid' });
    assert.match(badKey, /API kaliti yaroqsiz/);
  }
  pass('Google provider and API key errors are clear');

  // 10. Unauthorized domain error
  {
    const unauthorized = mapGoogleAuthError({ code: 'auth/unauthorized-domain' });
    assert.match(unauthorized, /Authorized Domains/);
    assert.match(unauthorized, /Authentication -> Settings/);
  }
  pass('Unauthorized domain error is clear');

  // 11. Other error messages
  {
    assert.match(mapGoogleAuthError({ code: 'auth/popup-closed-by-user' }), /Kirish oynasi yopildi/);
    assert.match(mapGoogleAuthError({ code: 'auth/network-request-failed' }), /Tarmoq/);
    assert.match(mapGoogleAuthError({ code: 'auth/web-storage-unsupported' }), /Chrome yoki Safari/);
    assert.match(mapGoogleAuthError({ code: 'auth/too-many-requests' }), /Juda ko'p urinish/);
    assert.match(mapGoogleAuthError({ code: 'auth/internal-error' }), /Firebase ichki xatosi/);
    assert.ok(mapGoogleAuthError({}).length > 0);
  }
  pass('Common Firebase auth errors mapped to Uzbek');

  // 12. AuthContext wiring and persistence source checks
  {
    const root = process.cwd();
    const authContext = fs.readFileSync(path.resolve(root, 'src/context/AuthContext.tsx'), 'utf-8');
    assert.ok(authContext.includes('onAuthStateChanged('), 'Auth state listener is preserved on page load');
    assert.ok(authContext.includes('completeGoogleRedirectSignIn'), 'Redirect result is processed on mount');
    assert.ok(authContext.includes('createGoogleSignInCoordinator'), 'Coordinator prevents duplicate login requests');
    assert.ok(authContext.includes('restoreLoginReturnTarget'), 'Previous page restore is wired');
    assert.ok(authContext.includes('fbSignOut'), 'Sign out flow is preserved');
    assert.ok(!authContext.includes('signInWithPopup('), 'Popup is no longer called directly without fallback');

    const firebaseService = fs.readFileSync(path.resolve(root, 'src/services/firebase.ts'), 'utf-8');
    assert.ok(firebaseService.includes('getAuth(app)'), 'Firebase Auth keeps default persistent browser storage');
    assert.ok(!firebaseService.includes('signOut('), 'Firebase init does not clear the saved login session');
    assert.ok(firebaseService.includes('firebaseConfig.apiKey'), 'Firebase config is not hardcoded or replaced');
    assert.ok(firebaseService.includes('TARGET_PROJECT_ID'), 'Firebase project configuration is preserved');
  }
  pass('Page refresh keeps auth state and config untouched');

  // 13. No other login methods existed; ensure auth API surface is preserved
  {
    const root = process.cwd();
    const authContext = fs.readFileSync(path.resolve(root, 'src/context/AuthContext.tsx'), 'utf-8');
    assert.ok(authContext.includes('signOutUser'));
    assert.ok(authContext.includes('refreshProfileAndUsage'));
    assert.ok(authContext.includes('clearAuthError'));
  }
  pass('Existing auth API surface preserved');

  console.log(`\nGoogle auth tests passed: ${passed}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
