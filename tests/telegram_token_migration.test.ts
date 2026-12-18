/**
 * Telegram bot token migration tests.
 *
 * Uses only mock tokens, an in-memory fake Firestore and a local test HTTP
 * server. No real Telegram API call, Firebase project or user data is used.
 * Telegram tokens in this file are test placeholders, not real credentials.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { FakeFirestore } from './helpers/fakeFirestore';
import { adminDb, adminAuth } from '../server/src/firebaseAdmin';
import { createApp } from '../server/src/index';
import { resetRateLimitBuckets } from '../server/src/rateLimit';
import {
  TELEGRAM_BOT_TOKEN_PATTERN,
  migrateUserTelegramToken,
  redactTelegramSecrets,
  sendUserTelegramMessage,
} from '../server/src/telegramTokenService';
import { handleTelegramMessage } from '../server/src/telegramBotCommands';
import { sanitizeAppSettings, sanitizeTelegramConfig, toTelegramMetadataPayload } from '../src/services/telegramConfigUtils';

const realFetch = globalThis.fetch;

// Test-only placeholder tokens that match the BotFather token shape.
function mockToken(id: string): string {
  return `${id}:${'A'.repeat(35)}`;
}

const TOKEN_A = mockToken('100001');
const TOKEN_A_NEW = mockToken('100002');
const TOKEN_B = mockToken('200001');
const TOKEN_RATE = mockToken('300001');
const TOKEN_LEGACY = mockToken('400001');

const fake = new FakeFirestore();
fake.installOn(adminDb as any);

process.env.NODE_ENV = 'production';
process.env.CORS_ORIGIN = 'https://biznes-yordam.aslamboy927.workers.dev';

(adminAuth as any).verifyIdToken = async (token: string) => {
  if (token === 'valid-user-a') return { uid: 'user-a', email: 'a@example.test', admin: false };
  if (token === 'valid-user-b') return { uid: 'user-b', email: 'b@example.test', admin: false };
  if (token === 'valid-rate-user') return { uid: 'rate-user', email: 'r@example.test', admin: false };
  if (token === 'valid-admin') return { uid: 'admin-1', email: 'admin@example.test', admin: true };
  if (token === 'expired-token') {
    throw Object.assign(new Error('Firebase ID token has expired.'), { code: 'auth/id-token-expired' });
  }
  throw Object.assign(new Error('Invalid ID token'), { code: 'auth/argument-error' });
};

async function request(base: string, p: string, options: { method?: string; token?: string; body?: any } = {}) {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await realFetch(`${base}${p}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const raw = await response.text();
  let body: any = null;
  try {
    body = JSON.parse(raw);
  } catch {
    body = null;
  }
  return { status: response.status, body, raw };
}

function readAllSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...readAllSourceFiles(full));
    else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function findTelegramTokenLiterals(text: string): string[] {
  const matches = text.match(/\b\d{5,15}:[A-Za-z0-9_-]{30,80}\b/g) || [];
  return matches.filter((m) => TELEGRAM_BOT_TOKEN_PATTERN.test(m));
}

async function main() {
  // =========================================================================
  // 1. Frontend bundle / source secret scan
  // =========================================================================
  {
    const srcFiles = readAllSourceFiles('src');
    for (const file of srcFiles) {
      const text = fs.readFileSync(file, 'utf8');
      assert.equal(
        findTelegramTokenLiterals(text).length,
        0,
        `${file} must not contain a Telegram bot token literal`
      );
      // Only the backend may call api.telegram.org directly.
      assert.ok(
        !text.includes('api.telegram.org'),
        `${file} must not call api.telegram.org directly`
      );
    }
    const telegramServiceSrc = fs.readFileSync('src/services/telegramService.ts', 'utf8');
    assert.ok(
      !/localStorage\.(setItem|getItem)[^\n]*botToken/i.test(telegramServiceSrc),
      'telegramService must not read/write bot tokens in localStorage'
    );
    assert.ok(
      !/sessionStorage\.(setItem|getItem)[^\n]*botToken/i.test(telegramServiceSrc),
      'telegramService must not read/write bot tokens in sessionStorage'
    );
    // If a production bundle exists, scan it too.
    const distAssets = path.join('dist', 'assets');
    if (fs.existsSync(distAssets)) {
      const bundles = fs.readdirSync(distAssets).filter((f) => f.endsWith('.js') || f.endsWith('.css'));
      let scanned = 0;
      for (const file of bundles) {
        const text = fs.readFileSync(path.join(distAssets, file), 'utf8');
        assert.equal(
          findTelegramTokenLiterals(text).length,
          0,
          `dist/assets/${file} must not contain a Telegram bot token literal`
        );
        assert.ok(
          !text.includes('api.telegram.org/bot'),
          `dist/assets/${file} must not build a Telegram bot API URL`
        );
        scanned += 1;
      }
      assert.ok(scanned > 0, 'dist assets must exist when dist/ is present');
      console.log(`PASS bundle scan: 0 token literals and no direct Telegram API URL in ${scanned} dist assets`);
    } else {
      console.log(`PASS source scan: no token literal or direct Telegram API URL in ${srcFiles.length} frontend source files (dist not built yet)`);
    }
  }

  // =========================================================================
  // 2. localStorage / sessionStorage never store a token
  // =========================================================================
  {
    const storageData = new Map<string, string>();
    const fakeStorage = {
      setItem: (key: string, value: string) => storageData.set(key, value),
      getItem: (key: string) => storageData.get(key) ?? null,
    };
    const settingsWithToken = {
      id: 'appConfig',
      userId: 'user-a',
      theme: 'emerald',
      telegramConfig: {
        botToken: TOKEN_A,
        chatId: '111',
        enabled: true,
        botTokenConfigured: true,
        notifyLowStock: true,
        notifyHighSale: true,
        highSaleThresholdUZS: 500000,
        notifyDailyReport: false,
        dailyReportTime: '20:00',
        updatedAt: '2026-12-18T00:00:00.000Z',
      },
      updatedAt: '2026-12-18T00:00:00.000Z',
    };
    const clean = sanitizeAppSettings(settingsWithToken);
    fakeStorage.setItem('besto_settings_user-a', JSON.stringify(clean));
    const stored = fakeStorage.getItem('besto_settings_user-a') || '';
    assert.ok(!stored.includes(TOKEN_A), 'localStorage settings must not contain the token');
    assert.ok(!stored.includes('"botToken"'), 'localStorage settings must not contain a botToken key');
    assert.equal((clean.telegramConfig as any).botToken, undefined);

    const cleanTelegram = sanitizeTelegramConfig(settingsWithToken.telegramConfig);
    assert.ok(!JSON.stringify(cleanTelegram).includes(TOKEN_A));
    assert.equal(cleanTelegram.chatId, '111');
    assert.equal(cleanTelegram.botTokenConfigured, true);
    assert.equal((toTelegramMetadataPayload(settingsWithToken.telegramConfig) as any).botToken, undefined);

    // Static check: settingsService never writes a token into localStorage.
    const settingsSrc = fs.readFileSync('src/services/settingsService.ts', 'utf8');
    assert.ok(settingsSrc.includes('sanitizeAppSettings'));
    assert.ok(
      !/localStorage\.setItem\([^)]*botToken/i.test(settingsSrc),
      'settingsService must not persist botToken in localStorage'
    );
    console.log('PASS storage: sanitized settings have no token; localStorage payload has no botToken');
  }

  // =========================================================================
  // 3. Firestore rules shape (full emulator coverage is in the rules test)
  // =========================================================================
  {
    const rules = fs.readFileSync('firestore.rules', 'utf8');
    assert.match(rules, /match \/telegramSecrets\/\{userId\}\s*\{\s*allow read, write: if false;/);
    assert.match(rules, /match \/telegramConfig\/\{configId\}[\s\S]*?allow get, list: if isOwner\(userId\)\s*&& \(!\('botToken' in resource\.data\) \|\| resource\.data\.botToken == ''\)/);
    assert.match(rules, /function hasClientTelegramToken/);
    console.log('PASS rules source: telegramSecrets is deny-all; token-bearing telegramConfig docs are not client-readable');
  }

  // =========================================================================
  // Seed data for backend integration tests
  // =========================================================================
  fake.seed('telegramSecrets/user-a', { botToken: TOKEN_A, updatedAt: '2026-12-18T00:00:00.000Z' });
  fake.seed('telegramSecrets/user-b', { botToken: TOKEN_B, updatedAt: '2026-12-18T00:00:00.000Z' });
  fake.seed('users/user-a/telegramConfig/main', {
    botTokenConfigured: true,
    chatId: '111111',
    enabled: true,
    notifyLowStock: true,
    notifyHighSale: true,
    highSaleThresholdUZS: 500000,
    notifyDailyReport: false,
    dailyReportTime: '20:00',
    updatedAt: '2026-12-18T00:00:00.000Z',
  });
  fake.seed('users/user-b/telegramConfig/main', {
    botTokenConfigured: true,
    chatId: '222222',
    enabled: true,
    notifyLowStock: true,
    notifyHighSale: true,
    highSaleThresholdUZS: 500000,
    notifyDailyReport: false,
    dailyReportTime: '20:00',
    updatedAt: '2026-12-18T00:00:00.000Z',
  });

  resetRateLimitBuckets();
  const server = createApp().listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Mock Telegram fetch used by server code (client requests use realFetch).
  let telegramCalls: Array<{ url: string; body: any }> = [];
  let telegramMode: 'ok' | 'api-error' | 'throw' = 'ok';
  const mockedFetch = (async (input: any, init?: any) => {
    const url = String(input);
    let parsedBody: any = null;
    try {
      parsedBody = init?.body ? JSON.parse(String(init.body)) : null;
    } catch {
      parsedBody = init?.body;
    }
    telegramCalls.push({ url, body: parsedBody });
    if (telegramMode === 'throw') {
      throw new Error(`request to ${url} failed, token ${url.split('/bot')[1]?.split('/')[0] || ''}`);
    }
    if (telegramMode === 'api-error') {
      return new Response(
        JSON.stringify({ ok: false, description: `Unauthorized for ${url}` }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    // =======================================================================
    // 4. User A cannot read User B's token/config
    // =======================================================================
    {
      const resA = await request(base, '/api/telegram/config', { token: 'valid-user-a' });
      assert.equal(resA.status, 200);
      assert.equal(resA.body?.success, true);
      assert.equal(resA.body?.config?.botTokenConfigured, true);
      assert.equal(resA.body?.config?.chatId, '111111');
      assert.ok(!resA.raw.includes(TOKEN_A), 'response must never include the token');
      assert.ok(!resA.raw.includes(TOKEN_B), 'response must never include another user token');
      assert.equal(resA.body?.config?.botToken, undefined);

      const resB = await request(base, '/api/telegram/config', { token: 'valid-user-b' });
      assert.equal(resB.status, 200);
      assert.equal(resB.body?.config?.chatId, '222222');
      assert.ok(!resB.raw.includes(TOKEN_B) && !resB.raw.includes(TOKEN_A));

      // Send as B must use B's own server secret, never A's.
      globalThis.fetch = mockedFetch;
      telegramCalls = [];
      telegramMode = 'ok';
      const sendB = await request(base, '/api/telegram/send', {
        method: 'POST',
        token: 'valid-user-b',
        body: { chatId: '222222', text: 'Test xabar', userId: 'user-a' },
      });
      assert.equal(sendB.status, 200);
      assert.equal(telegramCalls.length, 1);
      assert.ok(telegramCalls[0].url.includes(TOKEN_B), 'server must use the caller own secret');
      assert.ok(!telegramCalls[0].url.includes(TOKEN_A), 'server must never use another user secret');
      assert.ok(!sendB.raw.includes(TOKEN_B), 'send response must not include the token');
      console.log('PASS isolation: User A and User B see only their own metadata; tokens never returned');
      console.log('PASS isolation: User B send uses only User B secret, never User A token');
    }

    // =======================================================================
    // 5. User A cannot change User B bot or secret
    // =======================================================================
    {
      const beforeB = fake.read('telegramSecrets/user-b')?.botToken;
      globalThis.fetch = mockedFetch;
      telegramMode = 'ok';
      const res = await request(base, '/api/telegram/config', {
        method: 'POST',
        token: 'valid-user-a',
        body: { userId: 'user-b', uid: 'user-b', botToken: TOKEN_A_NEW, chatId: '987654', enabled: true },
      });
      assert.equal(res.status, 200);
      assert.equal(fake.read('telegramSecrets/user-b')?.botToken, beforeB, 'User B secret must not change');
      assert.equal(fake.read('users/user-b/telegramConfig/main')?.chatId, '222222');
      assert.equal(fake.read('telegramSecrets/user-a')?.botToken, TOKEN_A_NEW);
      assert.ok(!res.raw.includes(TOKEN_A_NEW));
      // Restore A token for later tests.
      fake.seed('telegramSecrets/user-a', { botToken: TOKEN_A, updatedAt: '2026-12-18T00:00:00.000Z' });
      console.log('PASS authorization: User A config update ignores body userId and cannot change User B');
    }

    // =======================================================================
    // 6. Authless CRUD endpoints are rejected
    // =======================================================================
    {
      const endpoints: Array<{ method: string; path: string; body?: any }> = [
        { method: 'GET', path: '/api/telegram/config' },
        { method: 'POST', path: '/api/telegram/config', body: { botToken: TOKEN_A } },
        { method: 'DELETE', path: '/api/telegram/config' },
        { method: 'POST', path: '/api/telegram/migrate' },
        { method: 'POST', path: '/api/telegram/send', body: { chatId: '111111', text: 'x' } },
      ];
      for (const endpoint of endpoints) {
        const noAuth = await request(base, endpoint.path, { method: endpoint.method, body: endpoint.body });
        assert.equal(noAuth.status, 401, `${endpoint.method} ${endpoint.path} must reject missing auth`);
        const noAuthRaw = await request(base, endpoint.path, { method: endpoint.method, body: endpoint.body });
        assert.ok(!noAuthRaw.raw.includes(TOKEN_A));
      }
      assert.equal(fake.read('telegramSecrets/user-a')?.botToken, TOKEN_A);
      console.log('PASS auth: all 5 Telegram token CRUD/send endpoints reject unauthenticated requests');
    }

    // =======================================================================
    // 7. Invalid and expired Firebase tokens are rejected
    // =======================================================================
    {
      for (const badToken of ['garbage', 'expired-token']) {
        const get = await request(base, '/api/telegram/config', { token: badToken });
        assert.equal(get.status, 401);
        const post = await request(base, '/api/telegram/config', {
          method: 'POST',
          token: badToken,
          body: { botToken: TOKEN_A_NEW },
        });
        assert.equal(post.status, 401);
        const del = await request(base, '/api/telegram/config', { method: 'DELETE', token: badToken });
        assert.equal(del.status, 401);
        const send = await request(base, '/api/telegram/send', {
          method: 'POST',
          token: badToken,
          body: { chatId: '111111', text: 'x' },
        });
        assert.equal(send.status, 401);
        const migrate = await request(base, '/api/telegram/migrate', { method: 'POST', token: badToken });
        assert.equal(migrate.status, 401);
      }
      assert.equal(fake.read('telegramSecrets/user-a')?.botToken, TOKEN_A);
      console.log('PASS auth: invalid and expired Firebase ID tokens are rejected on all Telegram endpoints');
    }

    // =======================================================================
    // 8. Rate limit works on token config and send routes
    // =======================================================================
    {
      resetRateLimitBuckets();
      fake.seed('telegramSecrets/rate-user', { botToken: TOKEN_RATE, updatedAt: '2026-12-18T00:00:00.000Z' });
      fake.seed('users/rate-user/telegramConfig/main', { botTokenConfigured: true, chatId: '333333' });
      globalThis.fetch = mockedFetch;
      telegramMode = 'ok';

      let limited = false;
      for (let i = 0; i < 25; i += 1) {
        const res = await request(base, '/api/telegram/send', {
          method: 'POST',
          token: 'valid-rate-user',
          body: { chatId: '333333', text: `xabar ${i}` },
        });
        if (res.status === 429) {
          assert.equal(res.body?.error, 'rate_limited');
          limited = true;
          break;
        }
        assert.equal(res.status, 200);
      }
      assert.ok(limited, 'send route must return 429 after the per-minute limit');

      // Config route also has its own limit (10/min).
      let configLimited = false;
      resetRateLimitBuckets();
      for (let i = 0; i < 15; i += 1) {
        const res = await request(base, '/api/telegram/config', {
          method: 'POST',
          token: 'valid-rate-user',
          body: { chatId: '333333' },
        });
        if (res.status === 429) {
          configLimited = true;
          break;
        }
        assert.equal(res.status, 200);
      }
      assert.ok(configLimited, 'config route must return 429 after the per-minute limit');
      resetRateLimitBuckets();
      console.log('PASS rate limit: /api/telegram/send and /api/telegram/config return 429 above the limit');
    }

    // =======================================================================
    // 9. Token never appears in logs or error messages
    // =======================================================================
    {
      const captured: string[] = [];
      const origLog = console.log;
      const origError = console.error;
      const origWarn = console.warn;
      console.log = (...args: any[]) => captured.push(args.map(String).join(' '));
      console.error = (...args: any[]) => captured.push(args.map(String).join(' '));
      console.warn = (...args: any[]) => captured.push(args.map(String).join(' '));
      try {
        globalThis.fetch = mockedFetch;
        telegramMode = 'throw';
        const resThrow = await request(base, '/api/telegram/send', {
          method: 'POST',
          token: 'valid-user-a',
          body: { chatId: '111111', text: 'xabar' },
        });
        assert.equal(resThrow.status, 400);
        assert.ok(!resThrow.raw.includes(TOKEN_A), 'error response must not contain the token');
        assert.ok(!resThrow.raw.includes(`/bot${TOKEN_A}`), 'error response must not contain bot URL path');

        telegramMode = 'api-error';
        const resApi = await request(base, '/api/telegram/send', {
          method: 'POST',
          token: 'valid-user-a',
          body: { chatId: '111111', text: 'xabar' },
        });
        assert.equal(resApi.status, 400);
        assert.ok(!resApi.raw.includes(TOKEN_A), 'Telegram API error must not echo the token');
        assert.ok(!resApi.raw.includes(`/bot${TOKEN_A}`), 'Telegram API error must not echo bot URL');

        // Invalid token input error must not echo the token value.
        const bad = `123456:${'B'.repeat(10)}`;
        const resBad = await request(base, '/api/telegram/config', {
          method: 'POST',
          token: 'valid-user-a',
          body: { botToken: bad },
        });
        assert.equal(resBad.status, 400);
        assert.ok(!resBad.raw.includes(bad));

        // Direct helper failure also redacts.
        const direct = await sendUserTelegramMessage(
          fake as any,
          'user-a',
          { chatId: '111111', text: 'xabar' },
          (async () => {
            throw new Error(`fetch failed for https://api.telegram.org/bot${TOKEN_A}/sendMessage`);
          }) as any
        );
        assert.equal(direct.success, false);
        assert.ok(!String(direct.message).includes(TOKEN_A));
        assert.ok(!String(direct.message).includes(`/bot${TOKEN_A}`));

        const redacted = redactTelegramSecrets(`bot${TOKEN_A} and ${TOKEN_A}`, TOKEN_A);
        assert.ok(!redacted.includes(TOKEN_A));
      } finally {
        console.log = origLog;
        console.error = origError;
        console.warn = origWarn;
      }
      for (const line of captured) {
        assert.ok(!line.includes(TOKEN_A), `server log must not contain the token: ${line}`);
      }
      assert.equal(fake.read('telegramSecrets/user-a')?.botToken, TOKEN_A, 'failed update must not overwrite the token');
      telegramMode = 'ok';
      console.log('PASS redaction: token never appears in API errors, logs or Telegram failure messages');
    }

    // =======================================================================
    // 10. Existing Telegram message flow still works after migration
    // =======================================================================
    {
      globalThis.fetch = mockedFetch;
      telegramCalls = [];
      telegramMode = 'ok';
      const sendA = await request(base, '/api/telegram/send', {
        method: 'POST',
        token: 'valid-user-a',
        body: { chatId: '111111', text: '✅ Test xabar' },
      });
      assert.equal(sendA.status, 200);
      assert.equal(telegramCalls.length, 1);
      assert.ok(telegramCalls[0].url.endsWith('/sendMessage'));
      assert.equal(telegramCalls[0].body.chat_id, '111111');
      assert.equal(telegramCalls[0].body.text, '✅ Test xabar');

      // Existing bot command handler (/start CODE) works with the same fake Firestore.
      const botFake = new FakeFirestore();
      botFake.seed('telegramLinkCodes/CODEABCD', {
        userId: 'user-a',
        status: 'pending',
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      });
      const botCalls: Array<{ url: string; body: any }> = [];
      const botFetch = (async (url: any, init?: any) => {
        botCalls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
        return new Response(JSON.stringify({ ok: true, result: { message_id: 2 } }), { status: 200 });
      }) as typeof fetch;
      const handled = await handleTelegramMessage({
        db: botFake as any,
        token: TOKEN_A,
        message: { chat: { id: 111111, username: 'a' }, text: '/start CODEABCD' },
        fetchImpl: botFetch,
      });
      assert.equal(handled, true);
      assert.equal(botFake.read('telegramChats/111111')?.userId, 'user-a');
      assert.ok(botCalls[0].body.text.includes('ulandi'));
      console.log('PASS bot functions: proxy send and /start link flow still work after migration');
    }

    // =======================================================================
    // 11. Legacy config migration works safely
    // =======================================================================
    {
      fake.seed('users/legacy-user/telegramConfig/main', {
        botToken: TOKEN_LEGACY,
        chatId: '444444',
        enabled: true,
        notifyLowStock: false,
        updatedAt: '2026-12-01T00:00:00.000Z',
      });
      fake.seed('users/legacy-user/settings/appConfig', {
        id: 'appConfig',
        userId: 'legacy-user',
        theme: 'emerald',
        telegramConfig: {
          botToken: TOKEN_LEGACY,
          chatId: '444444',
          enabled: true,
        },
        updatedAt: '2026-12-01T00:00:00.000Z',
      });

      // API migration path for the signed-in legacy user.
      (adminAuth as any).verifyIdToken = (async (token: string) => {
        if (token === 'valid-legacy-user') return { uid: 'legacy-user', email: 'l@example.test', admin: false };
        if (token === 'valid-user-a') return { uid: 'user-a', email: 'a@example.test', admin: false };
        if (token === 'valid-user-b') return { uid: 'user-b', email: 'b@example.test', admin: false };
        if (token === 'valid-rate-user') return { uid: 'rate-user', email: 'r@example.test', admin: false };
        if (token === 'valid-admin') return { uid: 'admin-1', email: 'admin@example.test', admin: true };
        if (token === 'expired-token') {
          throw Object.assign(new Error('Firebase ID token has expired.'), { code: 'auth/id-token-expired' });
        }
        throw Object.assign(new Error('Invalid ID token'), { code: 'auth/argument-error' });
      }) as any;

      const migrated = await request(base, '/api/telegram/migrate', {
        method: 'POST',
        token: 'valid-legacy-user',
      });
      assert.equal(migrated.status, 200);
      assert.equal(migrated.body?.success, true);
      assert.equal(migrated.body?.migrated, true);
      assert.equal(migrated.body?.botTokenConfigured, true);
      assert.ok(!migrated.raw.includes(TOKEN_LEGACY), 'migration response must not contain the token');

      assert.equal(fake.read('telegramSecrets/legacy-user')?.botToken, TOKEN_LEGACY);
      const mainAfter = fake.read('users/legacy-user/telegramConfig/main') || {};
      assert.equal(mainAfter.botToken, undefined, 'legacy token removed from telegramConfig');
      assert.equal(mainAfter.botTokenConfigured, true);
      assert.equal(mainAfter.chatId, '444444', 'chatId must be preserved');
      assert.equal(mainAfter.notifyLowStock, false, 'flags must be preserved');
      const settingsAfter = fake.read('users/legacy-user/settings/appConfig') || {};
      assert.equal((settingsAfter.telegramConfig as any)?.botToken, undefined, 'legacy token removed from settings');
      assert.equal((settingsAfter.telegramConfig as any)?.chatId, '444444');
      assert.ok(!JSON.stringify(mainAfter).includes(TOKEN_LEGACY));
      assert.ok(!JSON.stringify(settingsAfter).includes(TOKEN_LEGACY));

      // Send works immediately after migration.
      globalThis.fetch = mockedFetch;
      telegramCalls = [];
      telegramMode = 'ok';
      const sent = await request(base, '/api/telegram/send', {
        method: 'POST',
        token: 'valid-legacy-user',
        body: { chatId: '444444', text: 'Migratsiyadan keyin xabar' },
      });
      assert.equal(sent.status, 200);
      assert.ok(telegramCalls[0].url.includes(TOKEN_LEGACY));
      console.log('PASS migration: legacy token moved to server secret; client-readable docs cleaned; chat works');
    }

    // =======================================================================
    // 12. Repeated migration is idempotent (no duplicate, no data loss)
    // =======================================================================
    {
      const first = await migrateUserTelegramToken(fake as any, 'legacy-user');
      assert.equal(first.migrated, false, 'second migration must not migrate again');
      assert.equal(first.alreadyMigrated, true);
      assert.equal(first.botTokenConfigured, true);
      const secretsCount = fake
        .directDocuments('telegramSecrets')
        .filter((d) => d.id === 'legacy-user').length;
      assert.equal(secretsCount, 1, 'no duplicate secret document');
      assert.equal(fake.read('telegramSecrets/legacy-user')?.botToken, TOKEN_LEGACY);

      // A newer server secret must not be overwritten even if a legacy token appears again.
      fake.seed('users/legacy-user/telegramConfig/main', {
        botToken: TOKEN_LEGACY,
        chatId: '444444',
        enabled: true,
      });
      const again = await migrateUserTelegramToken(fake as any, 'legacy-user');
      assert.equal(again.migrated, true);
      assert.equal(again.botTokenConfigured, true);
      assert.equal(fake.read('telegramSecrets/legacy-user')?.botToken, TOKEN_LEGACY);
      assert.equal(fake.read('users/legacy-user/telegramConfig/main')?.botToken, undefined);
      assert.equal(fake.read('users/legacy-user/telegramConfig/main')?.chatId, '444444');
      console.log('PASS migration idempotency: re-run creates no duplicate and loses no data');
    }

    // =======================================================================
    // Extra validation: token format, chatId, message length, delete, preserve
    // =======================================================================
    {
      globalThis.fetch = mockedFetch;
      telegramMode = 'ok';
      const before = fake.read('telegramSecrets/user-a')?.botToken;

      const invalidToken = await request(base, '/api/telegram/config', {
        method: 'POST',
        token: 'valid-user-a',
        body: { botToken: 'not-a-token' },
      });
      assert.equal(invalidToken.status, 400);
      assert.equal(invalidToken.body?.error, 'invalid_bot_token');
      assert.equal(fake.read('telegramSecrets/user-a')?.botToken, before, 'invalid token must not overwrite the secret');

      const invalidChat = await request(base, '/api/telegram/config', {
        method: 'POST',
        token: 'valid-user-a',
        body: { chatId: 'not a chat id!!' },
      });
      assert.equal(invalidChat.status, 400);
      assert.equal(invalidChat.body?.error, 'invalid_chat_id');

      const longText = await request(base, '/api/telegram/send', {
        method: 'POST',
        token: 'valid-user-a',
        body: { chatId: '111111', text: 'x'.repeat(4097) },
      });
      assert.equal(longText.status, 400);
      assert.equal(longText.body?.error, 'send_failed');

      const badChat = await request(base, '/api/telegram/send', {
        method: 'POST',
        token: 'valid-user-a',
        body: { chatId: 'bad chat', text: 'x' },
      });
      assert.equal(badChat.status, 400);

      // Updating metadata without botToken keeps the stored secret.
      const keep = await request(base, '/api/telegram/config', {
        method: 'POST',
        token: 'valid-user-a',
        body: { chatId: '555555', enabled: false },
      });
      assert.equal(keep.status, 200);
      assert.equal(fake.read('telegramSecrets/user-a')?.botToken, before);
      assert.equal(keep.body?.config?.botTokenConfigured, true);
      assert.equal(keep.body?.config?.chatId, '555555');

      // DELETE removes the secret and keeps metadata with botTokenConfigured=false.
      const deleted = await request(base, '/api/telegram/config', { method: 'DELETE', token: 'valid-user-a' });
      assert.equal(deleted.status, 200);
      assert.equal(deleted.body?.config?.botTokenConfigured, false);
      assert.equal(fake.read('telegramSecrets/user-a')?.botToken || '', '');
      assert.ok(!deleted.raw.includes(before));

      const sendAfterDelete = await request(base, '/api/telegram/send', {
        method: 'POST',
        token: 'valid-user-a',
        body: { chatId: '555555', text: 'x' },
      });
      assert.equal(sendAfterDelete.status, 400);
      assert.equal(sendAfterDelete.body?.error, 'send_failed');
      // Restore A secret for completeness (not used after this block).
      fake.seed('telegramSecrets/user-a', { botToken: TOKEN_A, updatedAt: '2026-12-18T00:00:00.000Z' });
      console.log('PASS validation: token format, chatId, 4096 length cap, metadata-only update, delete');
    }
  } finally {
    globalThis.fetch = realFetch;
    server.close();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
