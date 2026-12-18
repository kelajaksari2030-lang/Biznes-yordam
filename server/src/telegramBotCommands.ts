/**
 * BESTO — Telegram bot kiruvchi buyruqlari (backend, long polling)
 *
 * Bot hozircha webhook'siz ishlaydi: server Telegram getUpdates API'sini
 * muntazam so'rab turadi va /today, /start KOD buyruqlariga javob beradi.
 *
 *  /today          — ulangan chatga bugungi kunlik hisobotni yuboradi.
 *  /start KOD      — saytda olingan kod bilan chatni foydalanuvchi hisobiga ulaydi.
 *
 * Talab: TELEGRAM_BOT_TOKEN. Token bo'lmasa polling ishlamaydi.
 */

import { adminDb } from './firebaseAdmin.js';
import { buildDailyReportText, getTashkentClock } from './telegramReportText.js';
import { sendTelegramText } from './telegramScheduler.js';

const HELP_TEXT = [
  'BESTO botiga xush kelibsiz!',
  '',
  'Buyruqlar:',
  '/today — bugungi kunlik hisobotni olish',
  '/start KOD — hisobni ulash (kodni saytdagi Sozlamalar bo\'limidan oling)',
].join('\n');

function parseCommand(text: string): { cmd: string; arg: string } | null {
  const raw = String(text || '').trim();
  if (!raw) return null;
  if (!raw.startsWith('/')) {
    // "today" yozilsa ham /today kabi qabul qilamiz.
    if (raw.toLowerCase() === 'today') return { cmd: 'today', arg: '' };
    return null;
  }
  const parts = raw.split(/\s+/);
  const cmd = parts[0].replace(/^\//, '').split('@')[0].toLowerCase();
  return { cmd, arg: (parts[1] || '').trim() };
}

export async function buildTodayReportForChat(params: {
  db: any;
  chatId: string;
  now?: Date;
}): Promise<{ text: string; linked: boolean }> {
  const { db, chatId } = params;
  const now = params.now || new Date();
  const chatSnap = await db.collection('telegramChats').doc(chatId).get();
  const userId = chatSnap.exists ? String(chatSnap.data()?.userId || '') : '';
  if (!userId) {
    return {
      linked: false,
      text:
        "Bu chat hali BESTO hisobiga ulanmagan.\nSaytda Sozlamalar bo'limidan kod oling va botga /start KOD ko'rinishida yuboring.",
    };
  }

  const { dateKey } = getTashkentClock(now);
  const [ordersSnap, productsSnap, profileSnap] = await Promise.all([
    db.collection('users').doc(userId).collection('orders').get(),
    db.collection('users').doc(userId).collection('products').get(),
    db.collection('users').doc(userId).collection('businessProfile').doc('main').get(),
  ]);
  const orders = ordersSnap.docs.map((d: any) => d.data() || {});
  const products = productsSnap.docs.map((d: any) => d.data() || {});
  const companyName = profileSnap.exists ? String(profileSnap.data()?.companyName || '') : '';

  const report = buildDailyReportText({ dateKey, companyName, orders, products });
  return { linked: true, text: `📅 BUGUNGI REJA VA HISOBOT\n\n${report}` };
}

export async function linkChatByCode(params: {
  db: any;
  code: string;
  chat: { id: string | number; username?: string; first_name?: string };
  now?: Date;
}): Promise<{ ok: boolean; text: string }> {
  const { db, chat } = params;
  const code = String(params.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{8}$/.test(code)) {
    return { ok: false, text: "Kod noto'g'ri. Saytdan 8 belgili kodni oling va /start KOD ko'rinishida yuboring." };
  }

  const codeRef = db.collection('telegramLinkCodes').doc(code);
  const chatId = String(chat.id);
  const chatRef = db.collection('telegramChats').doc(chatId);
  const nowMs = (params.now || new Date()).getTime();

  // The code check, chat link and code consumption must be one atomic unit.
  // Otherwise two chats can use the same code at the same time.
  const link = async (transaction: any): Promise<{ ok: boolean; text: string }> => {
    const snap = await transaction.get(codeRef);
    if (!snap.exists) {
      return { ok: false, text: "Kod topilmadi. Saytda yangi kod oling va qayta urinib ko'ring." };
    }
    const data = snap.data() || {};
    const expiresAt = data.expiresAt;
    let expiresMs = 0;
    if (expiresAt && typeof expiresAt.toMillis === 'function') {
      expiresMs = expiresAt.toMillis();
    } else if (expiresAt instanceof Date) {
      expiresMs = expiresAt.getTime();
    } else if (typeof expiresAt === 'number') {
      expiresMs = expiresAt;
    }
    if (data.status !== 'pending' || !Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      return { ok: false, text: "Kodning muddati tugagan yoki allaqachon ishlatilgan. Saytda yangi kod oling." };
    }

    const userId = String(data.userId || '');
    if (!userId) {
      return { ok: false, text: "Kod egasi topilmadi. Saytda yangi kod oling." };
    }

    transaction.set(
      chatRef,
      {
        userId,
        username: chat.username || '',
        firstName: chat.first_name || '',
        linkedAt: new Date(nowMs),
      },
      { merge: true }
    );
    transaction.set(codeRef, { status: 'linked', linkedAt: new Date(nowMs) }, { merge: true });

    return {
      ok: true,
      text: "✅ Hisobingiz ulandi!\nEndi /today yozsangiz, bugungi reja va hisobotni yuboraman.",
    };
  };

  if (typeof db.runTransaction === 'function') {
    return db.runTransaction(link);
  }
  return link({ get: (ref: any) => ref.get(), set: (ref: any, data: any, opts: any) => ref.set(data, opts) });
}

export async function handleTelegramMessage(params: {
  db: any;
  token: string;
  message: { chat?: { id?: number | string; username?: string; first_name?: string }; text?: string };
  now?: Date;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  const { db, token, message } = params;
  const chat = message?.chat;
  const chatId = chat?.id !== undefined && chat?.id !== null ? String(chat.id) : '';
  if (!chatId || !message?.text) return false;

  const parsed = parseCommand(message.text);
  if (!parsed) return false;

  let replyText = HELP_TEXT;
  if (parsed.cmd === 'today') {
    try {
      const res = await buildTodayReportForChat({ db, chatId, now: params.now });
      replyText = res.text;
    } catch (err: any) {
      console.error('[TelegramBot] /today error:', err?.message || err);
      replyText = 'Hisobotni olishda xatolik yuz berdi. Birozdan so\'ng qayta urinib ko\'ring.';
    }
  } else if (parsed.cmd === 'start') {
    if (!parsed.arg) {
      replyText = HELP_TEXT;
    } else {
      try {
        const res = await linkChatByCode({
          db,
          code: parsed.arg,
          chat: { id: chatId, username: chat?.username, first_name: chat?.first_name },
          now: params.now,
        });
        replyText = res.text;
      } catch (err: any) {
        console.error('[TelegramBot] /start error:', err?.message || err);
        replyText = "Hisobni ulashda xatolik yuz berdi. Birozdan so'ng qayta urinib ko'ring.";
      }
    }
  } else if (parsed.cmd !== 'help') {
    replyText = `Noma'lum buyruq.\n\n${HELP_TEXT}`;
  }

  return sendTelegramText(token, chatId, replyText, params.fetchImpl);
}

let updateOffset = 0;
let offsetHydrated = false;
let webhookWarned = false;

const BOT_STATE_COLLECTION = 'telegramBotState';
const BOT_STATE_DOC = 'main';

async function loadPersistedUpdateOffset(db: any): Promise<number> {
  if (!db || typeof db.collection !== 'function') return 0;
  try {
    const snap = await db.collection(BOT_STATE_COLLECTION).doc(BOT_STATE_DOC).get();
    const value = snap?.exists ? Number(snap.data()?.updateOffset) : 0;
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  } catch {
    return 0;
  }
}

async function persistUpdateOffset(db: any, value: number): Promise<void> {
  if (!db || typeof db.collection !== 'function') return;
  try {
    await db.collection(BOT_STATE_COLLECTION).doc(BOT_STATE_DOC).set(
      { updateOffset: value },
      { merge: true }
    );
  } catch (err: any) {
    console.warn('[TelegramBot] Cannot save update offset:', err?.message || err);
  }
}

/** Telegram getUpdates'dan kelgan yangilanishlarni qayta ishlash (testlarda ham ochiq). */
export async function pollTelegramUpdates(opts?: {
  db?: any;
  token?: string;
  fetchImpl?: typeof fetch;
  now?: Date;
  offset?: number;
}): Promise<{ processed: number; offset: number }> {
  const token = (opts?.token ?? process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
  if (!token) return { processed: 0, offset: updateOffset };

  const db = opts?.db || adminDb;
  const fetchImpl = opts?.fetchImpl || fetch;
  const explicitOffset = typeof opts?.offset === 'number';
  if (!explicitOffset && !offsetHydrated) {
    updateOffset = Math.max(updateOffset, await loadPersistedUpdateOffset(db));
    offsetHydrated = true;
  }
  let offset = explicitOffset ? opts!.offset! : updateOffset;

  const res = await fetchImpl(
    `https://api.telegram.org/bot${token}/getUpdates?offset=${offset}&timeout=0&limit=100`,
    { method: 'GET', signal: AbortSignal.timeout(10_000) }
  );
  const data: any = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    const desc = String(data?.description || res.status);
    if (!webhookWarned) {
      console.warn('[TelegramBot] getUpdates failed:', desc);
      if (desc.toLowerCase().includes('webhook')) {
        console.warn('[TelegramBot] Bot has a webhook set. Delete it with deleteWebhook to enable /today polling.');
      }
      webhookWarned = true;
    }
    return { processed: 0, offset };
  }
  webhookWarned = false;

  let processed = 0;
  const updates: any[] = Array.isArray(data.result) ? data.result : [];
  for (const update of updates) {
    if (typeof update?.update_id === 'number' && update.update_id >= offset) {
      offset = update.update_id + 1;
    }
    const message = update?.message || update?.edited_message;
    if (!message) continue;
    try {
      const sent = await handleTelegramMessage({
        db,
        token,
        message,
        now: opts?.now,
        fetchImpl,
      });
      if (sent) processed += 1;
    } catch (err: any) {
      console.error('[TelegramBot] update error:', err?.message || err);
    }
  }
  if (!explicitOffset && offset !== updateOffset) {
    updateOffset = offset;
    await persistUpdateOffset(db, offset);
  }
  return { processed, offset };
}

let botPollingStarted = false;
let pollRunning = false;

/** Serverni ishga tushirganda chaqiriladi. Token bo'lmasa hech narsa qilmaydi. */
export function startTelegramBotPolling(): void {
  if (botPollingStarted) return;
  if (String(process.env.TELEGRAM_BOT_POLLING_DISABLED || '').toLowerCase() === 'true') return;
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) return;

  botPollingStarted = true;
  const runSafe = async () => {
    if (pollRunning) return;
    pollRunning = true;
    try {
      await pollTelegramUpdates();
    } catch (err: any) {
      console.error('[TelegramBot] Poll error:', err?.message || err);
    } finally {
      pollRunning = false;
    }
  };

  setTimeout(runSafe, 8_000);
  setInterval(runSafe, 4_000);
  console.log('[TelegramBot] Polling started. Commands: /today, /start CODE');
}
