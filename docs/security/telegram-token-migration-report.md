# Telegram bot token migration report

Date: 2026-12-18
Branch: `security/telegram-token-migration`
Code commit: `bd4c137` (short SHA `bd4c137`; full `bd4c13712928ef3b3271b11620096ebe3abcfe54`)
Status: audit + implementation complete on the branch. No merge to `main`, no production deploy, no token rotation/revocation.

## 1. Architecture audit (before migration)

Where the token lived and how it was used:

- `users/{uid}/telegramConfig/main` had a `botToken` field. The owner could read and write it from the browser.
- `users/{uid}/settings/appConfig` stored a second copy at `telegramConfig.botToken` (written by `SettingsPage.tsx` via `settingsService.ts`).
- `settingsService.ts` cached the full settings object in `localStorage` under `besto_settings_<uid>`, including the token.
- `src/services/telegramService.ts` built `https://api.telegram.org/bot<TOKEN>/sendMessage` in the browser. The token was in the URL and visible in browser network logs.
- `SettingsPage.tsx` showed the token in a password input bound to Firestore state.
- The backend (`telegramScheduler.ts`, `telegramBotCommands.ts`, `manualPaymentService.ts`) used only `process.env.TELEGRAM_BOT_TOKEN` (the shared BESTO bot) and never read per-user tokens.
- Flow (before): browser reads token from Firestore → browser calls Telegram API directly. No backend involvement for the per-user bot.

Isolation and possible leak paths:

- Firestore rules restricted `telegramConfig` and `settings` to the owner. Another user or a non-admin could not read them (verified by emulator tests).
- A stolen or XSS-read token could be read from Firestore, from `localStorage`, or from browser network history.
- The backend never returned per-user tokens in API responses, but the browser had direct access to the raw Firestore field.
- URL query leak risk: the token was part of the Telegram API URL path in browser requests.
- Server log risk: existing backend code logs only Telegram `description` or error text; it never logs the env token.

## 2. Storage architecture

| Item | Before | After |
| --- | --- | --- |
| Bot token | `users/{uid}/telegramConfig/main.botToken` + `settings/appConfig.telegramConfig.botToken` + `localStorage` | `telegramSecrets/{uid}.botToken` (Firestore, server admin SDK only; client rules deny all) |
| Client metadata | token + chatId + flags | `users/{uid}/telegramConfig/main`: `botTokenConfigured`, `chatId`, flags, `updatedAt` |
| Frontend send | direct `fetch('https://api.telegram.org/bot<token>/...')` | `POST /api/telegram/send` with Firebase ID token |
| Token input | loaded from Firestore into the form | write-only field: user enters once, sent over HTTPS, token is never returned |

Each user still has an own bot token. No shared global token replaced per-user tokens. Storage is keyed only by the verified Firebase uid (`req.user.uid`); body `userId`/`uid` fields are ignored.
Firebase/Google Cloud Secret Manager: the backend already uses Render environment variables (`TELEGRAM_BOT_TOKEN`, Firebase service account) for server secrets. Adding per-user Secret Manager entries would need new cloud IAM/API setup and cost, so per-user tokens use a server-only Firestore collection (`telegramSecrets`) with `allow read, write: if false` instead. No new paid service or infrastructure was added.

## 3. Added and changed endpoints

All new endpoints require a valid Firebase ID token (`requireFirebaseAuth`, revocation check enabled) and have per-user rate limits. They return `Cache-Control: no-store` and never return a bot token.

| Method | Path | Rate limit | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/telegram/config` | none beyond auth | Read safe metadata for the caller (`botTokenConfigured`, chatId, flags). No token. |
| `POST` | `/api/telegram/config` | 10/min | Validate and save metadata; if `botToken` is sent, validate and store it in `telegramSecrets/{uid}`, set `botTokenConfigured: true`, remove legacy token fields. |
| `DELETE` | `/api/telegram/config` | 10/min | Delete the stored bot token; metadata stays with `botTokenConfigured: false`. |
| `POST` | `/api/telegram/migrate` | 10/min | Backward-compatible migration for the signed-in user's legacy Firestore token. Safe to call repeatedly. |
| `POST` | `/api/telegram/send` | 20/min | Send `{ chatId, text }` to Telegram from the backend using the user's own secret. Caps text at 4096 chars and validates chatId. |

Validation: token format `^\\d{5,15}:[A-Za-z0-9_-]{30,80}$`, chatId `^-?\\d{1,20}$` or `@username`, booleans and numeric threshold type-checked, `dailyReportTime` is `HH:MM`.

## 4. Firestore Rules changes (`firestore.rules`)

- Added `match /telegramSecrets/{userId} { allow read, write: if false; }` (explicit, plus default-deny). Only the backend admin SDK can read or write tokens.
- `telegramConfig`: owner get/list denied when the stored doc still contains a non-empty `botToken`; client create/update rejects any non-empty `botToken`. Metadata fields (`botTokenConfigured`, `chatId`, `enabled`) and existing size/key limits remain.
- `settings`: added `hasClientTelegramToken()` helper. Owner get/list is denied when the doc contains a non-empty nested `telegramConfig.botToken`; client create/update rejects a non-empty nested token. All other owner-only settings rules are unchanged.
- `telegramLinkCodes`, `telegramChats`, user subcollections and admin claim rules are unchanged.

Existing owner rules do not grant cross-user client access; admin claim still governs only subscription management.

## 5. Migration flow

1. Backend exposes `POST /api/telegram/migrate` and the frontend calls it automatically when the Telegram settings section opens.
2. `migrateUserTelegramToken` reads `telegramConfig/main.botToken` (or `settings/appConfig.telegramConfig.botToken` if absent).
3. If no server secret exists yet, the token is copied to `telegramSecrets/{uid}` first. If that write fails, legacy fields are left untouched, so the existing integration does not break.
4. After a successful secret write, `telegramConfig/main` is rewritten without `botToken` (metadata, chatId and flags preserved, `botTokenConfigured: true`) and `telegramConfig.botToken` is removed from `settings/appConfig`.
5. `POST /api/telegram/send` also migrates on the fly if the secret is missing but a legacy token exists.
6. On server startup, a background sweep (`migrateAllLegacyTelegramTokens`) scans `users` and migrates remaining legacy tokens (can be disabled with `TELEGRAM_MIGRATION_DISABLED=true`). It logs only counts, never uids or tokens.
7. Re-running migration is idempotent: an existing secret is never overwritten, no duplicate document is created, and metadata is not lost.

Missing `telegramSecrets` data on migration failure never deletes legacy data. Old documents that still contain a token become unreadable to clients under the new rules until migrated; the backend migration endpoint and sweep clean them.

## 6. Rollback plan

- Before rules deploy: code and rules are on the branch only.
- If the backend proxy fails after deploy: redeploy the previous backend and frontend build. `telegramSecrets` data is kept. Legacy fields were removed by migration, so a full rollback to the old client-token path requires restoring the token into legacy fields from `telegramSecrets` (admin SDK script) — not needed if only the proxy route is rolled back while backend stays.
- If a rules change causes problems: redeploy the previous `firestore.rules` with owner approval, keeping `telegramSecrets` deny-all. Do not delete `telegramSecrets` documents during rollback.
- Token rotation/revocation is not part of this change and is not done automatically.

## 7. Token rotation

Old tokens were readable by the browser (Firestore, `localStorage`, network history). After the branch is merged, backend deployed, rules deployed and legacy migration completes, rotate per-user bot tokens with BotFather (or revoke them) only with separate owner approval. Rotate only after migration: old browser bundles still hold old tokens until the new bundle is live.

## 8. Changed files

- `server/src/telegramTokenService.ts` (new): server-only token storage, validation, safe metadata, migration, redaction, backend send.
- `server/src/index.ts`: added 5 Telegram endpoints, rate limiters, startup migration sweep.
- `src/services/telegramConfigUtils.ts` (new): token-stripping sanitizers.
- `src/services/telegramService.ts`: backend proxy calls; no direct Telegram API, no token storage.
- `src/services/settingsService.ts`: strips token from Firestore writes and `localStorage` cache/reads.
- `src/types/modules.ts`: removed `botToken` from `TelegramConfig`, added `botTokenConfigured`.
- `src/components/SettingsPage.tsx`: write-only token field, save-token action, automatic migration call, proxy test message.
- `firestore.rules`: `telegramSecrets` deny-all; token-bearing docs not readable; client token writes denied.
- `tests/telegram_token_migration.test.ts` (new): migration and security test suite.
- `tests/firestore_rules_emulator.test.ts`: updated token rules tests (emulator).
- `tests/helpers/fakeFirestore.ts`: test helper support for nested collections, `delete()` and public doc ids.
- `package.json`: added the new test suite to `npm test`.
- `docs/security/telegram-token-migration-report.md` (this report).

## 9. Test and check results (actual)

All commands were run locally on the branch. Mock tokens and an in-memory fake Firestore / local Firestore emulator were used. No production data or real token was touched.

| Check | Result |
| --- | --- |
| `npm test` | PASS (exit 0), includes new `telegram_token_migration` suite and all existing suites |
| `npm run lint` | PASS (exit 0) |
| `npm run build` | PASS (exit 0); bundle scan inside migration test scanned 5 `dist/assets` files: 0 token literals, no `api.telegram.org/bot` |
| `npm run build:server` | PASS (exit 0) |
| `npm --prefix functions run build` | PASS (exit 0) |
| `npm audit` | `found 0 vulnerabilities` (exit 0) |
| `npm audit --omit=dev` | `found 0 vulnerabilities` (exit 0) |
| Firestore Emulator rules test (`npm run test:rules`, Java 25, `demo-biznesyordam-rules`) | PASS (exit 0), all `PASS rules` lines, `Script exited successfully (code 0)` |

Migration test suite (`tests/telegram_token_migration.test.ts`) results:

1. PASS bundle scan: 0 token literals and no direct Telegram API URL in 5 dist assets.
2. PASS storage: sanitized settings have no token; `localStorage` payload has no `botToken`.
3. PASS rules source: `telegramSecrets` is deny-all; token-bearing `telegramConfig` docs are not client-readable (full enforcement in emulator test).
4. PASS isolation: User A and User B see only their own metadata; tokens never returned.
5. PASS isolation: User B send uses only User B secret, never User A token.
6. PASS authorization: User A config update ignores body userId and cannot change User B.
7. PASS auth: all 5 Telegram CRUD/send endpoints reject unauthenticated requests.
8. PASS auth: invalid and expired Firebase ID tokens are rejected on all Telegram endpoints.
9. PASS rate limit: `/api/telegram/send` and `/api/telegram/config` return 429 above the limit.
10. PASS redaction: token never appears in API errors, logs or Telegram failure messages.
11. PASS bot functions: proxy send and `/start` link flow still work after migration.
12. PASS migration: legacy token moved to server secret; client-readable docs cleaned; chat works.
13. PASS migration idempotency: re-run creates no duplicate and loses no data.
14. PASS validation: token format, chatId, 4096 length cap, metadata-only update, delete.

Existing `tests/telegram_bot.test.ts` (link code generation, deep link, expiry) and `tests/security_audit_telegram.test.ts` (atomic link code) passed in `npm test`.

Emulator rules test additions (all PASS): client cannot write `botToken` into `telegramConfig`; legacy docs holding a bot token are not client-readable; client cannot write nested token into settings; `telegramSecrets` is server-only for owner, other user, admin claim and anonymous.

Not done in this phase: production deploy, Firestore rules deploy, merge to `main`, real bot token rotation/revocation, or an end-to-end browser test against production.

## 10. New risks and limitations

- Firestore rules must be deployed together with the new frontend/backend. Until rules are deployed, a legacy token field remains client-readable in existing data. Until migration runs, old token-bearing docs are unreadable to clients under the new rules; the backend sweep/endpoint cleans them.
- `telegramSecrets` uses Firestore admin SDK instead of Google Cloud Secret Manager. Access control is server IAM + admin credentials + deny-all rules. A leaked server service account still exposes secrets (same as any backend secret store).
- The two existing shared-bot features (scheduler, `/today`, `/start`, admin receipt notifications) continue to use `process.env.TELEGRAM_BOT_TOKEN`; this migration covers per-user notification bots.
- The background migration sweep scans the `users` collection on startup. For a large user base it adds read load; it can be disabled with `TELEGRAM_MIGRATION_DISABLED=true` and run through `POST /api/telegram/migrate`.
- `localStorage` already present on existing devices is cleaned when settings load; a device that never opens settings may keep an old cached token until then.
- Rate limiting is in-memory per backend instance (same as existing routes).
- Token validation rejects legacy tokens that do not match the standard BotFather format; such tokens are left in legacy fields for manual handling and are not copied to `telegramSecrets`.
