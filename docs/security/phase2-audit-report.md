# Phase 2 security audit report (after f88a677)

Date: 2026-12-18
Branch audit/tests: `security/phase2-audit-tests` (commit `f1a7166`, test isolation fix `047dd5a`)
Branch fixes: `security/phase2-fixes`
No merge to `main`, no production deploy, no real payment, no real user data touched.

## 1. Confirmed findings

### F-01 Token revocation was not checked on backend requests — Medium — FIXED (`cd7ecfe`)

- File: `server/src/authMiddleware.ts:57` (`adminAuth.verifyIdToken(token, true)` after fix; before fix no second argument).
- Attack: an admin whose `admin` claim was removed, or a disabled user, kept a valid ID token. `verifyIdToken(token)` only checks signature and expiry, so access continued until the token expired (normally up to 1 hour).
- Impact: removed admin could still call `/api/admin/payment/manual/*` (approve/reject payments, change card config) during that window.
- Reproduction test: `tests/security_audit_backend.test.ts` asserts `verifyIdToken` is called with `checkRevoked=true`. It failed before the fix (`checkRevoked` was undefined) and passes after.

### F-02 Telegram link code was not single-use under concurrency — Medium — FIXED (`2d5094d`)

- File: `server/src/telegramBotCommands.ts:69-132` (`linkChatByCode`). Before fix: read `telegramLinkCodes/{code}`, then write `telegramChats/{chatId}`, then mark code `linked` in separate non-transactional calls.
- Attack: send several `/start CODE` messages in parallel with the same code. All reads see `status == "pending"` before any write finishes.
- Impact: one code can link multiple chats to the same BESTO account. Daily reports and low-stock data are then sent to every linked chat, including an attacker chat that raced the owner. The code is an 8-character secret with 10-minute expiry, so exploitation needs a valid code, but the race itself was confirmed.
- Reproduction test: `tests/security_audit_telegram.test.ts` runs 5 parallel `linkChatByCode` calls. Before fix 5 of 5 returned `ok:true`; after fix exactly 1 succeeds. The fix uses one Firestore transaction for code check, chat write and code consumption.

### F-03 `generateAd` callable had no App Check, instance cap or timeout — Medium (dormant) — FIXED (`c3fbf6b`)

- File: `functions/src/index.ts:34-43`.
- Attack: if deployed, any authenticated Google account can call the callable directly from outside the BESTO frontend (Auth alone is not proof of app origin). Quota is per account, so many accounts can spam function invocations and Firestore transactions. No App Check, no `maxInstances`, no explicit timeout.
- Impact now: Low/Medium. `generateAd` is not deployed: live URL
  `https://asia-southeast1-gen-lang-client-0498548617.cloudfunctions.net/generateAd` returned HTTP 404, and `firebase.json` has no `functions` block. The code is dormant.
- Fix: added `enforceAppCheck: true`, `maxInstances: 10`, `timeoutSeconds: 30`.
- Deploy prerequisite: `firebase-applet-config.json` has empty `recaptchaSiteKey`; frontend has no App Check initialization. Deploying the function without adding App Check to the frontend would reject all legitimate calls. Do not deploy until that is done and approved.
- Reproduction test: `tests/security_audit_functions.test.ts` static checks. Failed before fix on App Check and passed after.

### F-04 Telegram bot token is stored where the browser can read it — Medium — PLAN ONLY (no code change)

- Files:
  - `src/components/SettingsPage.tsx:108-111`, `725-731` (saves and shows `botToken`)
  - `src/services/telegramService.ts:28-61`, `70-91` (reads/stores token, calls `api.telegram.org` directly)
  - `src/services/settingsService.ts:48`, `78` (caches full settings including token in `localStorage`)
  - `firestore.rules` `users/{userId}/telegramConfig/{configId}` and `settings/{settingsId}` (owner-only)
- Attack: XSS or a malicious extension reads `localStorage`/Firestore; shared device with open session; token appears in browser network URL to Telegram. Another BESTO user cannot read it through Firestore rules (owner-only; negative tests added).
- Impact: full control of the user's Telegram bot. Not a BESTO account takeover.
- Status: not changed, not rotated/revoked. Migration plan: `docs/security/telegram-bot-token-migration-plan.md`.

### F-05 Firebase Functions dependency advisories — Low/Moderate (dormant) — FIXED (`d78b177`)

- File: `functions/package.json`, `functions/package-lock.json`.
- Before fix: `npm --prefix functions audit` reported 9 moderate `uuid` advisories through old `firebase-admin`/`firebase-functions`.
- Fix: upgraded to `firebase-admin ^14.5.0`, `firebase-functions ^7.4.0`, engine `>=22` (same major generation as root). `npm --prefix functions audit` now reports 0 vulnerabilities; functions build passes. Dormant function, not deployed.

## 2. Firebase Functions deploy analysis (no config changed)

- Active callable in source: only `generateAd` (`functions/src/index.ts`). Helper files `generateAdHandler.ts` and `subscriptionAuthorization.ts` are imported only by it. No other functions exist.
- Usage path: `src/services/adBackendService.ts` calls backend `/api/generate-ad` when `VITE_BACKEND_API_URL` resolves; it calls `generateAd` only when no backend base URL is configured. Local `dist/` built in this audit does not contain the backend URL (build env not present), so production bundle configuration could not be proven from local files.
- Production state: callable endpoint returns 404 and `firebase.json` has no `functions` section; `deploy-firestore-rules.yml` deploys only Firestore rules. So `generateAd` is not part of production.
- Impact of adding `functions` to `firebase.json`: the next `firebase deploy` (or any workflow calling it) would create/update the `generateAd` function in `gen-lang-client-0498548617`, including IAM and runtime resources. CI only runs `npm --prefix functions run build`, so it would not deploy by itself.
- Recommendation: keep the callable dormant and out of automatic deploy until (1) App Check is initialized on the frontend with a real site key, (2) a dedicated manual deploy workflow with explicit approval is added. Otherwise, consider removing the callable fallback and functions source in a separate cleanup change.

## 3. Firestore rules review and test environment

- Emulator config already exists in `firebase.json` (`firestore` port 8080). CI workflow `.github/workflows/ci.yml` runs the emulator tests on push/PR to `main` and `security/**`.
- `tests/firestore_rules_emulator.test.ts` extended to test:
  - anonymous users denied on user docs, link codes and writes;
  - User A vs User B IDOR on `users`, profile fields (`currentPlan`, `subscriptionStatus`, `planExpiresAt`, `createdAt`), and 17 user subcollections including `settings`, `telegramConfig`, `orders`, `usage`;
  - owner escalation and self-delete blocked; usage is server-only; new user cannot self-assign paid plan/expiry/invalid status;
  - admin claim can manage own subscription only; email-only admin has no power;
  - `telegramLinkCodes` owner-only, 8 uppercase chars, pending only, expiry <= 15 min, extra keys rejected, client update/delete/list denied;
  - `telegramChats` owner-read only, writes denied; top-level `orders` owner-get only, list denied;
  - `telegramConfig` field size/key count and `settings` key count limits.
- Local run blocked: `emulators:exec` failed with `Could not spawn java -version` (no Java in this VM). These tests are prepared and wired into CI, but were NOT executed here. Must be treated as unverified until CI runs them.
- Rules code review found no cross-user read/write path. Server Admin SDK bypasses rules by design; server authorization is covered separately in section 4.

## 4. Auth, Admin and IDOR tests (executed, PASS)

File: `tests/security_audit_backend.test.ts` (in-memory Firestore + stubbed `verifyIdToken`).
- Missing token -> 401; invalid token -> 401; expired token -> 401 with expiry message; revoked token -> 401; valid user -> 200.
- All 5 admin endpoints (`GET/POST /api/admin/payment/manual/config`, `GET /api/admin/payment/manual/orders`, approve, reject) reject missing/invalid/expired tokens (401) and normal user (403), and allow admin claim (200).
- User B cannot read User A manual order status (404), submit User A receipt (404, order unchanged), read User A Click order status (404), list admin orders (403), or approve orders (403, state unchanged).
- Admin approve/reject mutations apply to seeded test data only.

## 5. Click tests (executed, PASS)

File: `tests/security_audit_click.test.ts` (in-memory Firestore; test keys only).
- Signature, `service_id`, action code, unknown order, amount, amount mismatch, wrong `merchant_prepare_id`, wrong `click_trans_id` rejection.
- Prepare state change, duplicate prepare idempotency, second transaction blocked.
- Complete provisions Pro plan once for 30 days; same-transaction replay does not extend again; different-transaction replay blocked.
- Cancel-after-paid blocked for both cancel action and complete with `error < 0`.
- Cancelled order stays cancelled; manual orders isolated from Click callbacks.
- Parallel prepare: exactly 1 of 5 succeeds.
- Parallel complete: all retries return success and plan is extended exactly once.
- Parallel complete/cancel ends in a consistent state.

## 6. Firebase API key and secret scan

- `firebase-applet-config.json:4` contains Firebase Web API key `AIza...` (public client identifier by design, also present in `dist/assets/index-*.js`).
- Live probe: Identity Toolkit sign-in with invalid credentials returned 400 `INVALID_LOGIN_CREDENTIALS` (key works for Firebase Auth as expected). Gemini API (`generativelanguage.googleapis.com`) with the same key returned 403 `PERMISSION_DENIED`, so the key is not usable for Gemini.
- Recommendation (console action, not changed): in Google Cloud Console restrict the key to required Firebase APIs only (Identity Toolkit, Token Service, Firestore, Firebase Installations, etc.) and authorized HTTP referrers (production domain + localhost dev only); enable App Check for Firebase products; rotate only if unusual usage is seen.
- No Gemini Developer API key, service account JSON or private key found in frontend source, local build, tracked files or scanned git history. `.env.local` is ignored and untracked. Placeholder strings exist in `.env.example`, tests and docs only.

## 7. False positives / non-findings

- Firestore cross-user IDOR on `users`, subscription fields, `settings`, `telegramConfig`, `telegramLinkCodes`: rules correctly scope to owner/claim. Not a vulnerability (emulator tests prepared; local execution blocked).
- Backend admin endpoints IDOR: all use `authGuard` + `requireAdminClaim`; tested, no bypass found.
- Click amount/order tampering, duplicate provisioning, replay, cancel-after-paid: already fixed in `f88a677`; all tests pass.
- Firebase client API key in repo/bundle: public by design; verified blocked for Gemini; not Critical.
- Server Admin SDK bypassing Firestore rules: expected design; server checks ownership/admin on every route tested.
- `functions/lib` contains no secrets; it is gitignored build output.

## 8. Commands run and results

- `npm test` (including 4 new audit test files): PASS after fixes (exit 0).
- `npm run lint`: PASS (exit 0).
- `npm run build:server`: PASS (exit 0).
- `npm run build`: PASS (exit 0, one existing dynamic-import warning in `multiBranchService`).
- `npm --prefix functions run build`: PASS (exit 0).
- `npm audit --audit-level=high`: PASS, 0 vulnerabilities.
- `npm --prefix functions audit --audit-level=high`: after fix PASS, 0 vulnerabilities (before fix: 9 moderate).
- Emulator rules test: FAILED to start — no Java (`Could not spawn java -version`). Not counted as PASS.
- No production deploy, no push to `main`, no real payment, no real user data access.
