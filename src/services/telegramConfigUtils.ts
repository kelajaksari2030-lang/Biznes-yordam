/**
 * BESTO — Telegram config sanitizers.
 * The bot token is server-side only. These helpers make sure no client code
 * stores, caches or returns a `botToken` field.
 */

import type { TelegramConfig } from '../types/modules';

function stripTokenKeys<T extends Record<string, any>>(value: T): T {
  const copy: Record<string, any> = { ...value };
  delete copy.botToken;
  delete copy.bot_token;
  return copy as T;
}

export function sanitizeTelegramConfig(raw: Partial<TelegramConfig> & Record<string, any>): TelegramConfig {
  const clean = stripTokenKeys(raw || {});
  return {
    botTokenConfigured: Boolean(clean.botTokenConfigured),
    chatId: typeof clean.chatId === 'string' ? clean.chatId : '',
    enabled: Boolean(clean.enabled),
    notifyLowStock: clean.notifyLowStock !== false,
    notifyHighSale: clean.notifyHighSale !== false,
    highSaleThresholdUZS: typeof clean.highSaleThresholdUZS === 'number' ? clean.highSaleThresholdUZS : 500000,
    notifyDailyReport: Boolean(clean.notifyDailyReport),
    dailyReportTime: typeof clean.dailyReportTime === 'string' ? clean.dailyReportTime : '20:00',
    updatedAt: typeof clean.updatedAt === 'string' ? clean.updatedAt : '',
  };
}

export function sanitizeAppSettings<T extends { telegramConfig?: any }>(settings: T): T {
  if (!settings || typeof settings !== 'object') return settings;
  const copy: any = { ...settings };
  if (copy.telegramConfig && typeof copy.telegramConfig === 'object') {
    copy.telegramConfig = stripTokenKeys(copy.telegramConfig);
  }
  return copy as T;
}

/** Returns safe metadata fields only — never a token. */
export function toTelegramMetadataPayload(config: Partial<TelegramConfig> & Record<string, any>): Record<string, any> {
  const clean = stripTokenKeys(config || {});
  const payload: Record<string, any> = {};
  if (typeof clean.chatId === 'string') payload.chatId = clean.chatId;
  if (typeof clean.enabled === 'boolean') payload.enabled = clean.enabled;
  if (typeof clean.notifyLowStock === 'boolean') payload.notifyLowStock = clean.notifyLowStock;
  if (typeof clean.notifyHighSale === 'boolean') payload.notifyHighSale = clean.notifyHighSale;
  if (typeof clean.highSaleThresholdUZS === 'number') payload.highSaleThresholdUZS = clean.highSaleThresholdUZS;
  if (typeof clean.notifyDailyReport === 'boolean') payload.notifyDailyReport = clean.notifyDailyReport;
  if (typeof clean.dailyReportTime === 'string') payload.dailyReportTime = clean.dailyReportTime;
  return payload;
}
