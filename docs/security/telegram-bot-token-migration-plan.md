# Telegram bot token: risk and backward-compatible migration plan

Date: 2026-12-18
Scope: Phase 2 security audit after commit `f88a677`.
Status: plan only. No token was rotated, revoked or changed.

## 1. Current risk (verified)

- The user's Telegram bot token is stored in Firestore at
  `users/{userId}/telegramConfig/main` (`botToken` field).
- The same token is also copied into `users/{userId}/settings/appConfig`
  as `telegramConfig.botToken` (see `SettingsPage.tsx` and `settingsService.ts`).
- The frontend reads the token and calls
  `https://api.telegram.org/bot<TOKEN>/sendMessage` directly from the browser
  (`src/services/telegramService.ts`).
- `settingsService.ts` also caches the full settings object in
  `localStorage` under `besto_settings_<uid>`, so the token stays in browser
  storage.
- The backend scheduler and bot polling use only `process.env.TELEGRAM_BOT_TOKEN`.
  The backend does not read per-user tokens from Firestore.

### What an attacker needs

A stolen token is not useful to another BESTO user through Firestore rules:
rules allow only the owner to read or write `telegramConfig` and `settings`
(negative tests are in `tests/firestore_rules_emulator.test.ts`).

The token can still leak through:
1. XSS or a malicious browser extension reading Firestore/localStorage.
2. A shared or compromised device with an open session.
3. Browser network logs, because the token is part of the Telegram API URL.
4. Any future rule regression that grants read access to another user.

### Severity

Medium. The token gives full control of the user's Telegram bot (read
updates, send messages, change bot settings). It is not a BESTO account
takeover, but it is a real secret stored in a client-readable location.

## 2. Target design

- Bot token never reaches the browser after migration.
- Option A (recommended for the shared app bot): use one bot owned by BESTO,
  keep its token only in the backend secret store (Render environment variable
  `TELEGRAM_BOT_TOKEN`). Users only store `chatId` and notification flags.
- Option B (per-user bots): store per-user tokens in a server-only collection
  `telegramSecrets/{uid}` that has `allow read, write: if false;` in
  `firestore.rules`. Only the backend admin SDK reads it.
- The browser calls a backend proxy endpoint
  `POST /api/telegram/send` (Firebase auth + rate limit + message length limit)
  instead of calling `api.telegram.org` directly.

## 3. Backward-compatible migration steps

### Step 0: freeze without breaking (no production change yet)

1. Keep current rules: owner-only read/write for `telegramConfig` and `settings`.
2. Do not rotate or revoke the token now. Do not write it to logs, issues or chat.
3. Add a static check that no new code logs `botToken` or `TELEGRAM_BOT_TOKEN`.

### Step 1: add server-side secret store and proxy (dark launch)

1. Add `telegramSecrets/{uid}` rules: `allow read, write: if false;`.
2. Add backend endpoint `POST /api/telegram/config` (auth required):
   - Accepts `botToken`, validates Telegram format, stores it in
     `telegramSecrets/{uid}` with admin SDK.
   - Writes only `botTokenConfigured: true` (no token) to the user's
     `telegramConfig/main` and removes `botToken` from that document.
   - Also removes `telegramConfig.botToken` from `settings/appConfig`.
3. Add backend endpoint `POST /api/telegram/send` (auth required, rate limit):
   - Reads token from `telegramSecrets/{uid}` (or server env for shared bot).
   - Validates `chatId` and caps `text` length (for example 4096 chars).
   - Calls Telegram from the server only.
4. Keep old frontend path working: if `telegramConfig.botToken` exists in
   legacy data, the frontend may still use it until the user saves settings
   again. New saves go through the server endpoint.

### Step 2: frontend switch with fallback

1. `saveTelegramConfig` sends the token to `POST /api/telegram/config` instead
   of writing it to Firestore.
2. `sendTelegramMessage` always calls `POST /api/telegram/send`.
3. `getTelegramConfig` reads `botTokenConfigured` only; show a masked field
   ("Token serverda saqlangan") instead of the real token.
4. `settingsService` stops persisting `botToken` in `localStorage`.
5. Fallback: if server says token missing but legacy Firestore field exists,
   show a one-time "Token migratsiya qiling" action that sends the legacy
   token to `POST /api/telegram/config` and clears both old fields.

### Step 3: cleanup

1. Backfill migration script (admin SDK, dry-run first):
   - For each `users/{uid}/telegramConfig/main` with `botToken`, copy the token
     to `telegramSecrets/{uid}`, set `botTokenConfigured: true`, delete
     `botToken` from `telegramConfig/main` and from `settings/appConfig`.
   - Never print tokens in script output. Log only uid and `migrated: true/false`.
2. After backfill and one release window, harden rules:
   - `telegramConfig`: reject `botToken` key on client create/update.
   - `settings`: reject nested `telegramConfig.botToken` on client write.
3. Remove the legacy client token path and `api.telegram.org` from the
   frontend CSP `connect-src` (keep it only if another feature needs it).

### Step 4: rotate (only with separate owner approval)

After the token is no longer stored client-side and all clients use the proxy,
rotate the bot token with BotFather. Never rotate during the migration window
because browsers still hold the old token.

## 4. Rollback

- Keep legacy Firestore fields during Step 1-2.
- If the proxy fails in production, revert the frontend to the legacy path
  (old fields still exist until Step 3 backfill). Do not delete
  `telegramSecrets` data during rollback.

## 5. Verification after implementation

- Firestore emulator: owner reads masked config; User B gets permission denied;
  client cannot read/write `telegramSecrets`.
- Backend tests: `POST /api/telegram/send` rejects missing/expired token,
  enforces rate limit, caps message size, and never returns the bot token.
- Bundle scan: no Telegram bot token in `dist/` or `localStorage` writes.
- Log scan: no token in server output.
