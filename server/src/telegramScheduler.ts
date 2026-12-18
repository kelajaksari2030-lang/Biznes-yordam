/**
 * BESTO — Telegram avtomatik hisobot va ombor ogohlantirishi (backend)
 *
 * Har daqiqada tekshiradi:
 *  - Har kuni belgilangan vaqtda (default 21:00, Toshkent) har bir ulangan chatga
 *    kunlik hisobot yuboriladi. Server uyquda bo'lgan bo'lsa, uyg'onganda eng
 *    so'nggi tugallangan kun uchun bir marta yuboradi.
 *  - Har kuni bir marta, kam qolgan tovar bo'lsa, ombor ogohlantirishi yuboriladi.
 *
 * Talab: Render Environment bo'limida TELEGRAM_BOT_TOKEN (BotFather tokeni).
 * Ixtiyoriy: TELEGRAM_REPORT_TIME (default "21:00"), TELEGRAM_SCHEDULER_DISABLED=true.
 * Token bo'lmasa scheduler ishlamaydi va serverga zarar bermaydi.
 */

import { adminDb } from './firebaseAdmin.js';
import {
  buildDailyReportText,
  buildLowStockText,
  getTashkentClock,
  shiftDateKey,
} from './telegramReportText.js';

export function isTelegramReportConfigured(): boolean {
  return Boolean((process.env.TELEGRAM_BOT_TOKEN || '').trim());
}

export function getReportScheduleMinutes(): number {
  const raw = (process.env.TELEGRAM_REPORT_TIME || '21:00').trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (!m) return 21 * 60;
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const min = Math.min(59, Math.max(0, Number(m[2])));
  return h * 60 + min;
}

export const TELEGRAM_SEND_TIMEOUT_MS = 8000;

export async function sendTelegramText(
  token: string,
  chatId: string,
  text: string,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(TELEGRAM_SEND_TIMEOUT_MS),
    });
    const data: any = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      console.error('[TelegramScheduler] sendMessage failed:', data?.description || res.status);
      return false;
    }
    return true;
  } catch (err: any) {
    console.error('[TelegramScheduler] sendMessage error:', err?.message || err);
    return false;
  }
}

interface ChatDoc {
  id: string;
  userId?: string;
  lastReportDate?: string;
  lastLowStockDate?: string;
}

export interface TelegramTickResult {
  skipped?: boolean;
  reportsSent: number;
  lowStockSent: number;
  errors: number;
}

/**
 * Bir marta tekshirish (tick). Testlarda alohida chaqirish uchun ochiq.
 */
export async function runTelegramTick(opts?: {
  now?: Date;
  db?: any;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<TelegramTickResult> {
  const result: TelegramTickResult = { reportsSent: 0, lowStockSent: 0, errors: 0 };
  const token = (opts?.token ?? process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
  if (!token) {
    result.skipped = true;
    return result;
  }

  const db = opts?.db || adminDb;
  const fetchImpl = opts?.fetchImpl || fetch;
  const now = opts?.now || new Date();
  const { dateKey, minutes } = getTashkentClock(now);
  const scheduleMinutes = getReportScheduleMinutes();

  // Kunlik hisobot qaysi kun uchun: vaqt kelgan bo'lsa bugun, aks holda kecha.
  const reportDateKey = minutes >= scheduleMinutes ? dateKey : shiftDateKey(dateKey, -1);

  let chats: ChatDoc[] = [];
  try {
    const snap = await db.collection('telegramChats').get();
    chats = snap.docs
      .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
      .filter((c: ChatDoc) => Boolean(c.userId));
  } catch (err: any) {
    console.error('[TelegramScheduler] Cannot read telegramChats:', err?.message || err);
    result.errors += 1;
    return result;
  }

  for (const chat of chats) {
    const userId = String(chat.userId);
    const chatId = chat.id;
    const needReport = chat.lastReportDate !== reportDateKey;
    const needLowStock = chat.lastLowStockDate !== dateKey;

    if (!needReport && !needLowStock) continue;

    let orders: any[] = [];
    let products: any[] = [];
    let companyName = '';

    try {
      const [ordersSnap, productsSnap, profileSnap] = await Promise.all([
        db.collection('users').doc(userId).collection('orders').get(),
        db.collection('users').doc(userId).collection('products').get(),
        db.collection('users').doc(userId).collection('businessProfile').doc('main').get(),
      ]);
      orders = ordersSnap.docs.map((d: any) => d.data() || {});
      products = productsSnap.docs.map((d: any) => d.data() || {});
      companyName = profileSnap.exists ? String(profileSnap.data()?.companyName || '') : '';
    } catch (err: any) {
      console.error(`[TelegramScheduler] Cannot load data for user ${userId}:`, err?.message || err);
      result.errors += 1;
      continue;
    }

    const chatRef = db.collection('telegramChats').doc(chatId);
    let reportSentForChat = false;

    if (needReport) {
      const text = buildDailyReportText({ dateKey: reportDateKey, companyName, orders, products });
      const ok = await sendTelegramText(token, chatId, text, fetchImpl);
      if (ok) {
        result.reportsSent += 1;
        reportSentForChat = true;
        try {
          await chatRef.set({ lastReportDate: reportDateKey }, { merge: true });
        } catch (err: any) {
          console.error('[TelegramScheduler] Cannot save lastReportDate:', err?.message || err);
        }
      } else {
        result.errors += 1;
      }
    } else if (needLowStock) {
      // Hisobot yuborilgan kuni alohida ogohlantirish yubormaymiz — hisobotda bor.
      const lowText = buildLowStockText(products);
      if (lowText) {
        const ok = await sendTelegramText(token, chatId, lowText, fetchImpl);
        if (ok) {
          result.lowStockSent += 1;
          try {
            await chatRef.set({ lastLowStockDate: dateKey }, { merge: true });
          } catch (err: any) {
            console.error('[TelegramScheduler] Cannot save lastLowStockDate:', err?.message || err);
          }
        } else {
          result.errors += 1;
        }
      } else {
        try {
          await chatRef.set({ lastLowStockDate: dateKey }, { merge: true });
        } catch {
          // ignore
        }
      }
    }

    if (reportSentForChat) {
      // Hisobot bilan birga bugungi ombor holati ham shu chatga yetib bordi.
      try {
        await chatRef.set({ lastLowStockDate: dateKey }, { merge: true });
      } catch {
        // ignore
      }
    }
  }

  return result;
}

let schedulerStarted = false;
let tickRunning = false;

/** Serverni ishga tushirganda chaqiriladi. Token bo'lmasa hech narsa qilmaydi. */
export function startTelegramScheduler(): void {
  if (schedulerStarted) return;
  if (String(process.env.TELEGRAM_SCHEDULER_DISABLED || '').toLowerCase() === 'true') {
    console.log('[TelegramScheduler] Disabled by TELEGRAM_SCHEDULER_DISABLED');
    return;
  }
  if (!isTelegramReportConfigured()) {
    console.warn('[TelegramScheduler] TELEGRAM_BOT_TOKEN is not set. Automatic reports are OFF.');
    return;
  }

  schedulerStarted = true;
  const runSafe = async () => {
    if (tickRunning) return;
    tickRunning = true;
    try {
      const res = await runTelegramTick();
      if (res.reportsSent > 0 || res.lowStockSent > 0) {
        console.log(
          `[TelegramScheduler] Sent reports=${res.reportsSent}, lowStock=${res.lowStockSent}, errors=${res.errors}`
        );
      }
    } catch (err: any) {
      console.error('[TelegramScheduler] Tick error:', err?.message || err);
    } finally {
      tickRunning = false;
    }
  };

  // Birinchi tekshiruv server ko'tarilgach 15 soniyada, keyin har 60 soniyada.
  setTimeout(runSafe, 15_000);
  setInterval(runSafe, 60_000);
  console.log(
    `[TelegramScheduler] Started. Daily report time (Tashkent): ${process.env.TELEGRAM_REPORT_TIME || '21:00'}`
  );
}
