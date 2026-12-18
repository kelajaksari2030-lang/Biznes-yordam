/**
 * BiznesYordam - Telegram Integration Service
 *
 * The bot token is stored on the backend only. The browser sends the token
 * once to `POST /api/telegram/config` over HTTPS and can never read it again.
 * Messages are sent through `POST /api/telegram/send`.
 */

import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db, auth, handleFirestoreError, OperationType, sanitizeFirestorePayload } from './firebase';
import { getBackendBaseUrl } from './payment';
import { BACKEND_URL_NOT_CONFIGURED_MESSAGE } from './backendConfig';
import { TelegramConfig } from '../types/modules';
import { sanitizeTelegramConfig, toTelegramMetadataPayload } from './telegramConfigUtils';

export const DEFAULT_TELEGRAM_CONFIG: TelegramConfig = {
  botTokenConfigured: false,
  chatId: '',
  enabled: false,
  notifyLowStock: true,
  notifyHighSale: true,
  highSaleThresholdUZS: 500000, // 500,000 UZS default threshold
  notifyDailyReport: false,
  dailyReportTime: '20:00',
  updatedAt: new Date().toISOString(),
};

async function getCurrentIdToken(): Promise<string> {
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new Error("Foydalanuvchi tizimga kirmagan");
  }
  return currentUser.getIdToken();
}

const TELEGRAM_CLIENT_TIMEOUT_MS = 10_000;

async function telegramApiRequest<T>(
  path: string,
  options?: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown }
): Promise<T> {
  const baseUrl = getBackendBaseUrl();
  if (!baseUrl) {
    throw new Error(BACKEND_URL_NOT_CONFIGURED_MESSAGE);
  }
  const token = await getCurrentIdToken();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TELEGRAM_CLIENT_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: options?.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
  } catch {
    throw new Error("Serverga ulanib bo'lmadi. Internetni tekshirib, qayta urinib ko'ring.");
  } finally {
    clearTimeout(timeoutId);
  }
  let data: any = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok || !data?.success) {
    throw new Error(data?.message || `So'rovda xatolik yuz berdi (${response.status}).`);
  }
  return data as T;
}

/**
 * Gets safe Telegram Configuration metadata. Never returns a bot token.
 */
export async function getTelegramConfig(userId: string): Promise<TelegramConfig> {
  if (!userId) return DEFAULT_TELEGRAM_CONFIG;
  const docRef = doc(db, 'users', userId, 'telegramConfig', 'main');
  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      return sanitizeTelegramConfig({ ...DEFAULT_TELEGRAM_CONFIG, ...snap.data() });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${userId}/telegramConfig/main`);
  }
  return DEFAULT_TELEGRAM_CONFIG;
}

/**
 * Saves safe Telegram Configuration metadata (no token).
 */
export async function saveTelegramConfig(
  userId: string,
  config: Partial<TelegramConfig>
): Promise<TelegramConfig> {
  if (!userId) throw new Error("Foydalanuvchi tizimga kirmagan");
  const docRef = doc(db, 'users', userId, 'telegramConfig', 'main');
  const existing = await getTelegramConfig(userId);

  const updated: TelegramConfig = sanitizeTelegramConfig({
    ...existing,
    ...config,
    // botTokenConfigured is server-owned metadata; the browser must not flip it.
    botTokenConfigured: existing.botTokenConfigured,
    updatedAt: new Date().toISOString(),
  });

  try {
    await setDoc(docRef, sanitizeFirestorePayload(updated));
    return updated;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${userId}/telegramConfig/main`);
    throw err;
  }
}

/**
 * Sends the bot token to the backend once. The response contains only safe
 * metadata (botTokenConfigured), never the token.
 */
export async function saveTelegramToken(botToken: string): Promise<TelegramConfig> {
  const data = await telegramApiRequest<{ config: any }>('/api/telegram/config', {
    method: 'POST',
    body: { botToken },
  });
  return sanitizeTelegramConfig({ ...DEFAULT_TELEGRAM_CONFIG, ...(data.config || {}) });
}

/**
 * Updates safe metadata on the backend without touching the stored token.
 */
export async function saveTelegramServerConfig(
  config: Partial<TelegramConfig>
): Promise<TelegramConfig> {
  const data = await telegramApiRequest<{ config: any }>('/api/telegram/config', {
    method: 'POST',
    body: toTelegramMetadataPayload(config),
  });
  return sanitizeTelegramConfig({ ...DEFAULT_TELEGRAM_CONFIG, ...(data.config || {}) });
}

/** Deletes the stored bot token on the backend. */
export async function deleteTelegramToken(): Promise<TelegramConfig> {
  const data = await telegramApiRequest<{ config: any }>('/api/telegram/config', { method: 'DELETE' });
  return sanitizeTelegramConfig({ ...DEFAULT_TELEGRAM_CONFIG, ...(data.config || {}) });
}

/** Backward-compatible on-demand migration of a legacy Firestore token. */
export async function migrateLegacyTelegramToken(): Promise<{
  migrated: boolean;
  alreadyMigrated: boolean;
  botTokenConfigured: boolean;
}> {
  const data = await telegramApiRequest<any>('/api/telegram/migrate', { method: 'POST' });
  return {
    migrated: Boolean(data.migrated),
    alreadyMigrated: Boolean(data.alreadyMigrated),
    botTokenConfigured: Boolean(data.botTokenConfigured),
  };
}

/**
 * Sends a Telegram Message through the backend proxy.
 */
export async function sendTelegramMessage(
  chatId: string,
  text: string
): Promise<{ success: boolean; message?: string }> {
  if (!chatId || !text) {
    return { success: false, message: "Chat ID va xabar matni to'liq emas" };
  }
  try {
    await telegramApiRequest('/api/telegram/send', {
      method: 'POST',
      body: { chatId, text },
    });
    return { success: true };
  } catch (err) {
    return { success: false, message: err instanceof Error ? err.message : String(err) };
  }
}

/** Telegram HTML parse_mode uchun dinamik matnlarni xavfsiz qiladi. */
export function escapeTelegramHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Sends Low Stock Alert to Telegram if enabled by owner
 */
export async function checkAndSendLowStockAlert(
  userId: string,
  productName: string,
  currentStock: number,
  minThreshold: number,
  unit: string = 'dona'
): Promise<void> {
  const config = await getTelegramConfig(userId);
  if (!config.enabled || !config.notifyLowStock || !config.chatId) {
    return;
  }

  const safeProductName = escapeTelegramHtml(productName);
  const safeUnit = escapeTelegramHtml(unit);
  const safeStock = escapeTelegramHtml(currentStock);
  const safeThreshold = escapeTelegramHtml(minThreshold);
  const text = `⚠️ <b>BESTO: Ombor Ogohlantirish!</b>\n\n` +
    `📦 Mahsulot: <b>${safeProductName}</b>\n` +
    `🔻 Qoldiq: <b>${safeStock} ${safeUnit}</b> (Chegara: ${safeThreshold} ${safeUnit})\n` +
    `💡 Iltimos, xomashyo yoki tovar zaxirasini to'ldiring!`;

  await sendTelegramMessage(config.chatId, text);
}

/**
 * Sends High-Value Sale Alert to Telegram if enabled by owner
 */
export async function checkAndSendHighSaleAlert(
  userId: string,
  orderNumber: string,
  customerName: string,
  totalAmountUZS: number
): Promise<void> {
  const config = await getTelegramConfig(userId);
  if (
    !config.enabled ||
    !config.notifyHighSale ||
    !config.chatId ||
    totalAmountUZS < config.highSaleThresholdUZS
  ) {
    return;
  }

  const safeOrderNumber = escapeTelegramHtml(orderNumber);
  const safeCustomerName = escapeTelegramHtml(customerName);
  const safeAmount = escapeTelegramHtml(Number(totalAmountUZS).toLocaleString());
  const text = `🎉 <b>BESTO: Yirik Sotuv Muvaffaqiyatli!</b>\n\n` +
    `🧾 Buyurtma: <b>${safeOrderNumber}</b>\n` +
    `👤 Mijoz: <b>${safeCustomerName}</b>\n` +
    `💰 Summa: <b>${safeAmount} UZS</b>\n` +
    `🚀 Tabriklaymiz, a'lo ko'rsatkich!`;

  await sendTelegramMessage(config.chatId, text);
}
