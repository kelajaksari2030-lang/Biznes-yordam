/**
 * BESTO — Per-user Telegram bot token storage (server-only)
 *
 * New architecture:
 *  - Bot tokens live only in `telegramSecrets/{uid}` (Firestore admin SDK only;
 *    client rules deny all reads and writes).
 *  - `users/{uid}/telegramConfig/main` keeps only safe metadata
 *    (chatId, flags, botTokenConfigured).
 *  - `users/{uid}/settings/appConfig` never stores a token.
 *  - The token never goes to the browser and is never written to logs or
 *    API responses.
 *
 * Legacy migration:
 *  - Old configurations that still have `botToken` in `telegramConfig/main`
 *    or `settings/appConfig.telegramConfig.botToken` are copied to
 *    `telegramSecrets/{uid}` first. Only after the secret write succeeds are
 *    the legacy fields removed. Re-running migration is safe (idempotent).
 */

import { adminDb } from './firebaseAdmin.js';

export const TELEGRAM_SECRETS_COLLECTION = 'telegramSecrets';
export const TELEGRAM_BOT_TOKEN_PATTERN = /^\d{5,15}:[A-Za-z0-9_-]{30,80}$/;
export const TELEGRAM_CHAT_ID_PATTERN = /^(-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/;
export const MAX_TELEGRAM_MESSAGE_LENGTH = 4096;

export class TelegramTokenError extends Error {
  code: string;
  statusCode: number;
  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface TelegramConfigMetadata {
  botTokenConfigured: boolean;
  chatId: string;
  enabled: boolean;
  notifyLowStock: boolean;
  notifyHighSale: boolean;
  highSaleThresholdUZS: number;
  notifyDailyReport: boolean;
  dailyReportTime: string;
  updatedAt: string;
}

export interface TelegramConfigInput {
  botToken?: unknown;
  chatId?: unknown;
  enabled?: unknown;
  notifyLowStock?: unknown;
  notifyHighSale?: unknown;
  highSaleThresholdUZS?: unknown;
  notifyDailyReport?: unknown;
  dailyReportTime?: unknown;
}

export interface TelegramMigrationResult {
  migrated: boolean;
  alreadyMigrated: boolean;
  botTokenConfigured: boolean;
}

export function isValidTelegramBotToken(token: unknown): token is string {
  return typeof token === 'string' && TELEGRAM_BOT_TOKEN_PATTERN.test(token.trim());
}

/**
 * Removes any Telegram bot token (and bot URL path segment) from a text before
 * it is returned in an API response or written to a server log.
 */
export function redactTelegramSecrets(input: unknown, knownToken?: string): string {
  let text = typeof input === 'string' ? input : String(input ?? '');
  if (knownToken) {
    text = text.split(knownToken).join('[REDACTED]');
  }
  // Generic BotFather token shape (digits:alphanumeric).
  text = text.replace(/\b\d{5,15}:[A-Za-z0-9_-]{30,80}\b/g, '[REDACTED]');
  // `/bot<token>/` path segments.
  text = text.replace(/\/bot[^/\s]+/g, '/bot[REDACTED]');
  return text;
}

function metadataRef(db: any, uid: string) {
  return db.collection('users').doc(uid).collection('telegramConfig').doc('main');
}

function settingsRef(db: any, uid: string) {
  return db.collection('users').doc(uid).collection('settings').doc('appConfig');
}

export function telegramSecretRef(db: any, uid: string) {
  return db.collection(TELEGRAM_SECRETS_COLLECTION).doc(uid);
}

function toBool(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') {
    throw new TelegramTokenError('invalid_config', `${field} true yoki false bo'lishi kerak.`, 400);
  }
  return value;
}

function toNumber(value: unknown, field: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TelegramTokenError('invalid_config', `${field} manfiy bo'lmagan son bo'lishi kerak.`, 400);
  }
  return Math.round(value);
}

function toTime(value: unknown, fallback: string): string {
  if (value === undefined) return fallback;
  const raw = String(value ?? '').trim();
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(raw)) {
    throw new TelegramTokenError('invalid_config', "dailyReportTime HH:MM formatda bo'lishi kerak.", 400);
  }
  return raw.length === 4 ? `0${raw}` : raw;
}

export function validateTelegramChatId(value: unknown): string {
  const chatId = String(value ?? '').trim();
  if (!chatId || chatId.length > 128 || !TELEGRAM_CHAT_ID_PATTERN.test(chatId)) {
    throw new TelegramTokenError('invalid_chat_id', "Telegram chat ID noto'g'ri.", 400);
  }
  return chatId;
}

function stripTokenFields(data: Record<string, any> | undefined): Record<string, any> {
  const copy: Record<string, any> = { ...(data || {}) };
  delete copy.botToken;
  delete copy.bot_token;
  return copy;
}

function buildMetadata(
  existing: Record<string, any> | undefined,
  input: TelegramConfigInput,
  botTokenConfigured: boolean,
  nowIso: string
): TelegramConfigMetadata {
  const base = stripTokenFields(existing);
  const chatIdInput = input.chatId !== undefined ? input.chatId : base.chatId;
  const chatId = chatIdInput === '' || chatIdInput === undefined
    ? ''
    : validateTelegramChatId(chatIdInput);

  return {
    botTokenConfigured,
    chatId,
    enabled: toBool(input.enabled, 'enabled', Boolean(base.enabled)),
    notifyLowStock: toBool(input.notifyLowStock, 'notifyLowStock', base.notifyLowStock !== false),
    notifyHighSale: toBool(input.notifyHighSale, 'notifyHighSale', base.notifyHighSale !== false),
    highSaleThresholdUZS: toNumber(
      input.highSaleThresholdUZS,
      'highSaleThresholdUZS',
      typeof base.highSaleThresholdUZS === 'number' ? base.highSaleThresholdUZS : 500000
    ),
    notifyDailyReport: toBool(input.notifyDailyReport, 'notifyDailyReport', Boolean(base.notifyDailyReport)),
    dailyReportTime: toTime(input.dailyReportTime, typeof base.dailyReportTime === 'string' ? base.dailyReportTime : '20:00'),
    updatedAt: nowIso,
  };
}

/**
 * Reads the server-only bot token for a user. Never exposed to clients.
 */
export async function getTelegramSecret(db: any, uid: string): Promise<string> {
  const snap = await telegramSecretRef(db, uid).get();
  if (!snap.exists) return '';
  const data: any = snap.data() || {};
  return typeof data.botToken === 'string' ? data.botToken.trim() : '';
}

/**
 * Writes the server-only bot token for a user. Returns false when no token was saved.
 */
export async function setTelegramSecret(db: any, uid: string, botToken: string): Promise<void> {
  if (!isValidTelegramBotToken(botToken)) {
    throw new TelegramTokenError('invalid_bot_token', "Telegram bot token formati noto'g'ri.", 400);
  }
  await telegramSecretRef(db, uid).set({
    botToken: botToken.trim(),
    updatedAt: new Date().toISOString(),
  });
}

async function readLegacyToken(db: any, uid: string): Promise<string> {
  const mainSnap = await metadataRef(db, uid).get();
  const mainData: any = mainSnap.exists ? mainSnap.data() || {} : {};
  const mainToken = typeof mainData.botToken === 'string' ? mainData.botToken.trim() : '';
  if (mainToken) return mainToken;

  const settingsSnap = await settingsRef(db, uid).get();
  const settingsData: any = settingsSnap.exists ? settingsSnap.data() || {} : {};
  const settingsToken =
    typeof settingsData?.telegramConfig?.botToken === 'string'
      ? settingsData.telegramConfig.botToken.trim()
      : '';
  return settingsToken;
}

/**
 * Removes the token from the client-readable settings document only.
 */
async function cleanupLegacySettingsToken(db: any, uid: string): Promise<boolean> {
  const ref = settingsRef(db, uid);
  const snap = await ref.get();
  if (!snap.exists) return false;
  const data: any = snap.data() || {};
  if (!data.telegramConfig || typeof data.telegramConfig !== 'object') return false;
  if (!('botToken' in data.telegramConfig) && !('bot_token' in data.telegramConfig)) return false;

  const cleanTelegramConfig = stripTokenFields(data.telegramConfig);
  await ref.set({ ...data, telegramConfig: cleanTelegramConfig }, { merge: false });
  return true;
}

/**
 * Safe metadata read. The token is never included.
 */
export async function getTelegramConfigMetadata(db: any, uid: string): Promise<TelegramConfigMetadata> {
  const snap = await metadataRef(db, uid).get();
  const data: any = snap.exists ? snap.data() || {} : {};
  const secret = await getTelegramSecret(db, uid);
  const legacy = secret ? '' : await readLegacyToken(db, uid);
  return {
    botTokenConfigured: Boolean(secret || legacy),
    chatId: typeof data.chatId === 'string' ? data.chatId : '',
    enabled: Boolean(data.enabled),
    notifyLowStock: data.notifyLowStock !== false,
    notifyHighSale: data.notifyHighSale !== false,
    highSaleThresholdUZS: typeof data.highSaleThresholdUZS === 'number' ? data.highSaleThresholdUZS : 500000,
    notifyDailyReport: Boolean(data.notifyDailyReport),
    dailyReportTime: typeof data.dailyReportTime === 'string' ? data.dailyReportTime : '20:00',
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : '',
  };
}

/**
 * Creates or updates the safe metadata and (optionally) replaces the server
 * secret token. Writing the secret first guarantees that an existing token is
 * never lost when validation or Firestore fails.
 */
export async function saveTelegramConfigForUser(
  db: any,
  uid: string,
  input: TelegramConfigInput
): Promise<TelegramConfigMetadata> {
  const existingSnap = await metadataRef(db, uid).get();
  const existing: any = existingSnap.exists ? existingSnap.data() || {} : {};
  const nowIso = new Date().toISOString();

  let botTokenConfigured = Boolean(await getTelegramSecret(db, uid));
  const incomingToken = input.botToken;

  if (incomingToken !== undefined && incomingToken !== null && incomingToken !== '') {
    if (!isValidTelegramBotToken(incomingToken)) {
      throw new TelegramTokenError('invalid_bot_token', "Telegram bot token formati noto'g'ri.", 400);
    }
    // Validate metadata before touching the stored token.
    const validated = buildMetadata(existing, input, true, nowIso);
    await setTelegramSecret(db, uid, incomingToken.trim());
    botTokenConfigured = true;
    await metadataRef(db, uid).set(validated, { merge: false });
    await cleanupLegacySettingsToken(db, uid);
    return validated;
  }

  const metadata = buildMetadata(existing, input, botTokenConfigured, nowIso);
  await metadataRef(db, uid).set(metadata, { merge: false });
  await cleanupLegacySettingsToken(db, uid);
  return metadata;
}

/**
 * Deletes the bot token for a user and keeps metadata without a token.
 */
export async function deleteTelegramSecretForUser(db: any, uid: string): Promise<TelegramConfigMetadata> {
  const existingSnap = await metadataRef(db, uid).get();
  const existing: any = existingSnap.exists ? existingSnap.data() || {} : {};
  const secretRef = telegramSecretRef(db, uid);
  if (typeof secretRef.delete === 'function') {
    await secretRef.delete();
  } else if (typeof secretRef.set === 'function') {
    await secretRef.set({ botToken: '', updatedAt: new Date().toISOString() });
  }
  const metadata = buildMetadata(existing, {}, false, new Date().toISOString());
  await metadataRef(db, uid).set(metadata, { merge: false });
  await cleanupLegacySettingsToken(db, uid);
  return metadata;
}

/**
 * Backward-compatible migration. Copies a legacy token to
 * `telegramSecrets/{uid}` and then removes the token from client-readable
 * documents. Idempotent: an existing secret is never overwritten, and a
 * failed secret write leaves legacy data in place.
 */
export async function migrateUserTelegramToken(db: any, uid: string): Promise<TelegramMigrationResult> {
  const existingSecret = await getTelegramSecret(db, uid);
  const legacyToken = existingSecret ? '' : await readLegacyToken(db, uid);
  const haveToken = Boolean(existingSecret || legacyToken);

  if (!existingSecret && legacyToken) {
    if (!isValidTelegramBotToken(legacyToken)) {
      // Keep legacy data intact, but remove nothing and report not migrated.
      return { migrated: false, alreadyMigrated: false, botTokenConfigured: false };
    }
    await setTelegramSecret(db, uid, legacyToken);
  }

  const existingSnap = await metadataRef(db, uid).get();
  const existing: any = existingSnap.exists ? existingSnap.data() || {} : {};
  const hadLegacyMainToken = typeof existing.botToken === 'string' && existing.botToken !== '';
  const metadata = buildMetadata(existing, {}, haveToken, new Date().toISOString());
  await metadataRef(db, uid).set(metadata, { merge: false });
  const hadLegacySettingsToken = await cleanupLegacySettingsToken(db, uid);

  return {
    migrated: Boolean(!existingSecret && legacyToken) || hadLegacyMainToken || hadLegacySettingsToken,
    alreadyMigrated: Boolean(existingSecret) && !hadLegacyMainToken && !hadLegacySettingsToken,
    botTokenConfigured: haveToken,
  };
}

/**
 * Best-effort background sweep for legacy tokens. Logs only counts; never
 * logs uids, tokens or errors that contain a token.
 */
export async function migrateAllLegacyTelegramTokens(db: any): Promise<{ scanned: number; migrated: number; failed: number }> {
  let scanned = 0;
  let migrated = 0;
  let failed = 0;
  try {
    const usersSnap = await db.collection('users').get();
    for (const doc of usersSnap.docs || []) {
      const uid = String(doc.id || '');
      if (!uid) continue;
      scanned += 1;
      try {
        const result = await migrateUserTelegramToken(db, uid);
        if (result.migrated) migrated += 1;
      } catch {
        failed += 1;
      }
    }
  } catch {
    // Reading users failed; nothing else to do.
  }
  return { scanned, migrated, failed };
}

export interface TelegramSendResult {
  success: boolean;
  message?: string;
}

/**
 * Sends a Telegram message for a user through the backend only. The token is
 * read from `telegramSecrets/{uid}` (or migrated on the fly from legacy data).
 * The token never appears in the response, error text or logs.
 */
export async function sendUserTelegramMessage(
  db: any,
  uid: string,
  params: { chatId?: unknown; text?: unknown },
  fetchImpl: typeof fetch = fetch
): Promise<TelegramSendResult> {
  let chatId: string;
  try {
    chatId = validateTelegramChatId(params.chatId);
  } catch (err: any) {
    return { success: false, message: err?.message || "Telegram chat ID noto'g'ri." };
  }

  const text = typeof params.text === 'string' ? params.text : '';
  if (!text.trim()) {
    return { success: false, message: "Xabar matni bo'sh." };
  }
  if (text.length > MAX_TELEGRAM_MESSAGE_LENGTH) {
    return { success: false, message: `Xabar ${MAX_TELEGRAM_MESSAGE_LENGTH} belgidan oshmasligi kerak.` };
  }

  let token = await getTelegramSecret(db, uid);
  if (!token) {
    // Backward-compatible on-the-fly migration before failing.
    try {
      await migrateUserTelegramToken(db, uid);
      token = await getTelegramSecret(db, uid);
    } catch {
      token = '';
    }
  }
  if (!token) {
    return { success: false, message: "Bot token serverda saqlanmagan. Iltimos, token kiriting." };
  }

  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(8000),
    });
    const data: any = await res.json().catch(() => null);
    if (data?.ok) {
      return { success: true };
    }
    const description = redactTelegramSecrets(data?.description || `Telegram API xatoligi (${res.status})`, token);
    return { success: false, message: description };
  } catch (err: any) {
    const safeMessage = redactTelegramSecrets(err?.message || 'Telegram API xatoligi', token);
    return { success: false, message: safeMessage };
  }
}
