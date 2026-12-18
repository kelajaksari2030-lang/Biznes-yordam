/**
 * BESTO — Karta orqali qo'lda to'lov xizmati
 *
 * YTT/Click merchant bo'lmaganda ishlatiladi:
 *  1. Foydalanuvchi Pro/Ultra uchun buyurtma yaratadi (summa serverda belgilanadi).
 *  2. Sayt karta raqami va buyurtma kodini ko'rsatadi.
 *  3. Foydalanuvchi chekni yuboradi — server uni adminning Telegram chatiga uzatadi.
 *  4. Admin panelda tasdiqlagach, tarif atomar tranzaksiya bilan ochiladi.
 *
 * Sozlamalar Firestore: paymentConfig/manualCard (faqat backend admin SDK yozadi).
 */

import { randomInt, randomUUID } from 'node:crypto';
import { adminDb } from './firebaseAdmin.js';
import { PLAN_PRICES, PaidPlanType } from './clickService.js';

export class ManualPaymentError extends Error {
  code: string;
  statusCode: number;
  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface ManualPaymentConfig {
  cardNumber: string;
  cardOwner: string;
  adminTelegramChatId: string;
  updatedAt?: string;
  updatedBy?: string;
}

export type ManualOrderStatus = 'awaiting_receipt' | 'pending_review' | 'paid' | 'rejected';

export interface ManualOrderRecord {
  id: string;
  code: string;
  userId: string;
  userEmail: string | null;
  plan: PaidPlanType;
  amount: number;
  currency: 'UZS';
  status: ManualOrderStatus;
  provider: 'manual_card';
  createdAt: string;
  updatedAt: string;
  receiptNote?: string;
  receiptSubmittedAt?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  completedAt?: string;
  rejectReason?: string;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizeCardNumber(raw: string): string {
  return String(raw || '').replace(/\D/g, '');
}

export function formatCardNumber(raw: string): string {
  const digits = normalizeCardNumber(raw);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

export function isValidCardNumber(raw: string): boolean {
  const digits = normalizeCardNumber(raw);
  return digits.length >= 16 && digits.length <= 19;
}

export function generateOrderCode(): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  }
  return code;
}

function configDoc() {
  return adminDb.collection('paymentConfig').doc('manualCard');
}

function orderDoc(orderId: string) {
  return adminDb.collection('orders').doc(orderId);
}

export async function getManualPaymentConfig(): Promise<ManualPaymentConfig> {
  const snap = await configDoc().get();
  const data: any = snap.exists ? snap.data() || {} : {};
  return {
    cardNumber: normalizeCardNumber(data.cardNumber || ''),
    cardOwner: String(data.cardOwner || '').trim(),
    adminTelegramChatId: String(data.adminTelegramChatId || '').trim(),
    ...(data.updatedAt ? { updatedAt: String(data.updatedAt) } : {}),
    ...(data.updatedBy ? { updatedBy: String(data.updatedBy) } : {}),
  };
}

export async function saveManualPaymentConfig(
  input: { cardNumber?: string; cardOwner?: string; adminTelegramChatId?: string },
  adminUid: string
): Promise<ManualPaymentConfig> {
  const cardNumber = normalizeCardNumber(input.cardNumber || '');
  const cardOwner = String(input.cardOwner || '').trim();
  const adminTelegramChatId = String(input.adminTelegramChatId || '').replace(/\s+/g, '');

  if (!isValidCardNumber(cardNumber)) {
    throw new ManualPaymentError('invalid_card_number', "Karta raqami 16-19 xonali bo'lishi kerak.");
  }
  if (cardOwner.length < 2 || cardOwner.length > 80) {
    throw new ManualPaymentError('invalid_card_owner', "Karta egasining ismini to'liq kiriting.");
  }
  if (adminTelegramChatId && !/^-?\d{5,20}$/.test(adminTelegramChatId)) {
    throw new ManualPaymentError('invalid_chat_id', "Telegram chat ID faqat raqamlardan iborat bo'lishi kerak.");
  }

  const payload = {
    cardNumber,
    cardOwner,
    adminTelegramChatId,
    updatedAt: new Date().toISOString(),
    updatedBy: adminUid,
  };
  await configDoc().set(payload, { merge: true });
  return payload;
}

/**
 * Admin o'zining ulangan Telegram chatini topadi (telegramChats -> userId == admin uid).
 */
export async function detectAdminTelegramChat(adminUid: string): Promise<{ chatId: string; username: string } | null> {
  try {
    const snap = await adminDb
      .collection('telegramChats')
      .where('userId', '==', adminUid)
      .limit(1)
      .get();
    if (snap.empty) return null;
    const doc = snap.docs[0];
    const data: any = doc.data() || {};
    return {
      chatId: doc.id,
      username: String(data.username || data.userName || ''),
    };
  } catch (err: any) {
    console.error('[ManualPayment] detectAdminTelegramChat error:', err?.message || err);
    return null;
  }
}

export async function createManualOrder(
  userId: string,
  userEmail: string | null,
  plan: PaidPlanType
): Promise<{
  orderId: string;
  code: string;
  amount: number;
  plan: PaidPlanType;
  cardNumber: string;
  cardOwner: string;
}> {
  if (!PLAN_PRICES[plan]) {
    throw new ManualPaymentError('invalid_plan', "Noto'g'ri tarif tanlandi.");
  }
  const config = await getManualPaymentConfig();
  if (!config.cardNumber) {
    throw new ManualPaymentError(
      'manual_payment_not_configured',
      "Karta orqali to'lov hali sozlanmagan. Iltimos, administratorga murojaat qiling.",
      503
    );
  }

  const nowIso = new Date().toISOString();
  const orderId = `mc_${Date.now()}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  let code = generateOrderCode();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const existing = await adminDb
        .collection('orders')
        .where('code', '==', code)
        .limit(1)
        .get();
      if (existing.empty) break;
      code = generateOrderCode();
    } catch {
      // Network check failure must not create an infinite loop.
      break;
    }
  }

  const record: ManualOrderRecord = {
    id: orderId,
    code,
    userId,
    userEmail: userEmail || null,
    plan,
    amount: PLAN_PRICES[plan].amount,
    currency: 'UZS',
    status: 'awaiting_receipt',
    provider: 'manual_card',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  await orderDoc(orderId).set(record);

  return {
    orderId,
    code,
    amount: record.amount,
    plan,
    cardNumber: config.cardNumber,
    cardOwner: config.cardOwner,
  };
}

export async function getManualOrderForUser(
  orderId: string,
  userId: string
): Promise<{ orderId: string; status: ManualOrderStatus; plan: PaidPlanType; code: string } | null> {
  const snap = await orderDoc(orderId).get();
  if (!snap.exists) return null;
  const data: any = snap.data() || {};
  if (data.userId !== userId || data.provider !== 'manual_card') return null;
  return {
    orderId,
    status: data.status as ManualOrderStatus,
    plan: data.plan as PaidPlanType,
    code: String(data.code || orderId.slice(-6).toUpperCase()),
  };
}

function parseImageDataUrl(dataUrl: string): { buffer: Buffer; mime: string; ext: string } {
  const m = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!m) {
    throw new ManualPaymentError('invalid_image', "Faqat JPG, PNG yoki WEBP rasm yuboriladi.", 400);
  }
  const mime = `image/${m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase()}`;
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const buffer = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length) {
    throw new ManualPaymentError('invalid_image', "Rasm bo'sh.", 400);
  }
  if (buffer.length > 4.5 * 1024 * 1024) {
    throw new ManualPaymentError('image_too_large', "Rasm hajmi juda katta. Qisqaroq skrinshot yuboring.", 413);
  }
  return { buffer, mime, ext };
}

function buildReceiptCaption(order: ManualOrderRecord, note: string): string {
  const planName = order.plan === 'ultra' ? 'Ultra' : 'Pro';
  const lines = [
    "💳 Yangi to'lov cheki — BESTO",
    `🔖 Buyurtma kodi: #${order.code}`,
    `📦 Tarif: ${planName}`,
    `💰 Summa: ${order.amount.toLocaleString('en-US').replace(/,/g, ' ')} so'm`,
    `👤 Foydalanuvchi: ${order.userEmail || order.userId}`,
  ];
  if (note) lines.push(`📝 Izoh: ${note}`);
  lines.push('', "Tasdiqlash yoki rad etish: Sayt → Sozlamalar → To'lovlar (Admin)");
  return lines.join('\n');
}

/**
 * Chekni adminning Telegram chatiga yuboradi (rasm bo'lsa sendPhoto, aks holda sendMessage).
 * Telegram sozlanmagan bo'lsa false qaytaradi — buyurtma baribir admin panelda ko'rinadi.
 */
export async function notifyAdminReceipt(
  order: ManualOrderRecord,
  note: string,
  image?: { buffer: Buffer; mime: string; ext: string },
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) return false;

  let chatId = '';
  try {
    const config = await getManualPaymentConfig();
    chatId = config.adminTelegramChatId || '';
  } catch {
    chatId = '';
  }
  if (!chatId) return false;

  const caption = buildReceiptCaption(order, note);

  try {
    if (image) {
      const form = new FormData();
      form.append('chat_id', chatId);
      form.append('caption', caption);
      form.append('photo', new Blob([new Uint8Array(image.buffer)], { type: image.mime }), `chek.${image.ext}`);
      const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendPhoto`, {
        method: 'POST',
        body: form as any,
      });
      const data: any = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        console.error('[ManualPayment] sendPhoto failed:', data?.description || res.status);
        return false;
      }
      return true;
    }

    const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: caption, disable_web_page_preview: true }),
    });
    const data: any = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      console.error('[ManualPayment] sendMessage failed:', data?.description || res.status);
      return false;
    }
    return true;
  } catch (err: any) {
    console.error('[ManualPayment] Telegram notify error:', err?.message || err);
    return false;
  }
}

export async function submitManualReceipt(params: {
  orderId: string;
  userId: string;
  note?: string;
  screenshotDataUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ status: ManualOrderStatus; telegramSent: boolean; code: string }> {
  const { orderId, userId } = params;
  const note = String(params.note || '').trim().slice(0, 500);
  if (!note && !params.screenshotDataUrl) {
    throw new ManualPaymentError('receipt_required', "Chek rasmini yuklang yoki izoh yozing.", 400);
  }

  const ref = orderDoc(orderId);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new ManualPaymentError('order_not_found', 'Buyurtma topilmadi.', 404);
  }
  const order = snap.data() as ManualOrderRecord;
  if (order.userId !== userId || order.provider !== 'manual_card') {
    throw new ManualPaymentError('order_not_found', 'Buyurtma topilmadi.', 404);
  }
  if (order.status === 'paid') {
    return { status: 'paid', telegramSent: false, code: order.code || '' };
  }
  if (order.status === 'rejected') {
    throw new ManualPaymentError('order_rejected', "Bu buyurtma bekor qilingan. Yangi buyurtma yarating.", 400);
  }

  const image = params.screenshotDataUrl ? parseImageDataUrl(params.screenshotDataUrl) : undefined;

  // Claim the receipt atomically so one order cannot be submitted many times and spam Telegram.
  const claim = await adminDb.runTransaction(async (transaction) => {
    const freshSnap = await transaction.get(ref);
    if (!freshSnap.exists) {
      throw new ManualPaymentError('order_not_found', 'Buyurtma topilmadi.', 404);
    }
    const fresh = freshSnap.data() as ManualOrderRecord;
    if (fresh.userId !== userId || fresh.provider !== 'manual_card') {
      throw new ManualPaymentError('order_not_found', 'Buyurtma topilmadi.', 404);
    }
    if (fresh.status === 'paid') {
      return { alreadyPaid: true as const, order: fresh };
    }
    if (fresh.status === 'rejected') {
      throw new ManualPaymentError('order_rejected', "Bu buyurtma bekor qilingan. Yangi buyurtma yarating.", 400);
    }
    if (fresh.status !== 'awaiting_receipt') {
      throw new ManualPaymentError(
        'receipt_already_submitted',
        "Chek allaqachon yuborilgan. Admin tekshirishini kuting.",
        409
      );
    }

    const nowIso = new Date().toISOString();
    transaction.update(ref, {
      status: 'pending_review',
      receiptNote: note,
      receiptSubmittedAt: nowIso,
      telegramNotified: false,
      updatedAt: nowIso,
    });
    return { alreadyPaid: false as const, order: fresh };
  });

  if (claim.alreadyPaid) {
    return { status: 'paid', telegramSent: false, code: claim.order.code || '' };
  }

  const telegramSent = await notifyAdminReceipt(claim.order, note, image, params.fetchImpl);
  try {
    await ref.update({
      telegramNotified: telegramSent,
      updatedAt: new Date().toISOString(),
    });
  } catch {
    // The order is already in pending_review and visible to the admin panel.
  }

  return { status: 'pending_review', telegramSent, code: claim.order.code || '' };
}

export async function listManualOrders(): Promise<any[]> {
  const snap = await adminDb.collection('orders').where('provider', '==', 'manual_card').get();
  const list = snap.docs.map((d: any) => {
    const data: any = d.data() || {};
    return {
      orderId: d.id,
      code: data.code || d.id.slice(-6).toUpperCase(),
      userId: data.userId || '',
      userEmail: data.userEmail || null,
      plan: data.plan,
      amount: data.amount,
      status: data.status,
      createdAt: data.createdAt || '',
      receiptNote: data.receiptNote || '',
      receiptSubmittedAt: data.receiptSubmittedAt || '',
      reviewedAt: data.reviewedAt || '',
      rejectReason: data.rejectReason || '',
    };
  });
  list.sort((a: any, b: any) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return list.slice(0, 100);
}

/**
 * Admin to'lovni tasdiqlaydi: buyurtma 'paid' bo'ladi va foydalanuvchi tarifi atomar ochiladi.
 */
export async function approveManualOrder(
  orderId: string,
  adminUid: string
): Promise<{ status: 'paid'; plan: PaidPlanType; planExpiresAt: string; userId: string }> {
  const ref = orderDoc(orderId);
  return adminDb.runTransaction(async (transaction) => {
    const orderSnap = await transaction.get(ref);
    if (!orderSnap.exists) {
      throw new ManualPaymentError('order_not_found', 'Buyurtma topilmadi.', 404);
    }
    const order = orderSnap.data() as ManualOrderRecord;
    if (order.provider !== 'manual_card') {
      throw new ManualPaymentError('invalid_order', "Bu buyurtma karta to'lovi emas.", 400);
    }
    if (order.status === 'paid') {
      const snapUser = await transaction.get(adminDb.collection('users').doc(order.userId));
      const userData: any = snapUser.exists ? snapUser.data() || {} : {};
      return {
        status: 'paid' as const,
        plan: order.plan,
        planExpiresAt: String(userData.planExpiresAt || ''),
        userId: order.userId,
      };
    }
    if (order.status === 'rejected') {
      throw new ManualPaymentError('order_rejected', "Bekor qilingan buyurtmani tasdiqlab bo'lmaydi.", 400);
    }

    const userRef = adminDb.collection('users').doc(order.userId);
    const userSnap = await transaction.get(userRef);
    const now = new Date();
    const planDays = PLAN_PRICES[order.plan]?.durationDays || 30;
    const durationMs = planDays * 24 * 60 * 60 * 1000;

    let baseDate = now;
    if (userSnap.exists) {
      const userData: any = userSnap.data() || {};
      if (userData.planExpiresAt && userData.currentPlan === order.plan) {
        const currentExpiry = new Date(userData.planExpiresAt);
        if (!isNaN(currentExpiry.getTime()) && currentExpiry > now) {
          baseDate = currentExpiry;
        }
      }
    }
    const newExpiryIso = new Date(baseDate.getTime() + durationMs).toISOString();
    const nowIso = now.toISOString();

    transaction.update(ref, {
      status: 'paid',
      reviewedBy: adminUid,
      reviewedAt: nowIso,
      completedAt: nowIso,
      updatedAt: nowIso,
    });

    if (userSnap.exists) {
      transaction.update(userRef, {
        currentPlan: order.plan,
        subscriptionStatus: 'active',
        planExpiresAt: newExpiryIso,
        updatedAt: nowIso,
      });
    } else {
      transaction.set(userRef, {
        uid: order.userId,
        email: order.userEmail || null,
        currentPlan: order.plan,
        subscriptionStatus: 'active',
        planExpiresAt: newExpiryIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    console.log(`[ManualPayment] Order ${orderId} approved by ${adminUid}. User ${order.userId} -> ${order.plan} until ${newExpiryIso}`);
    return {
      status: 'paid' as const,
      plan: order.plan,
      planExpiresAt: newExpiryIso,
      userId: order.userId,
    };
  });
}

export async function rejectManualOrder(
  orderId: string,
  adminUid: string,
  reason?: string
): Promise<{ status: 'rejected' }> {
  const ref = orderDoc(orderId);
  return adminDb.runTransaction(async (transaction) => {
    const snap = await transaction.get(ref);
    if (!snap.exists) {
      throw new ManualPaymentError('order_not_found', 'Buyurtma topilmadi.', 404);
    }
    const order = snap.data() as ManualOrderRecord;
    if (order.provider !== 'manual_card') {
      throw new ManualPaymentError('invalid_order', "Bu buyurtma karta to'lovi emas.", 400);
    }
    if (order.status === 'paid') {
      throw new ManualPaymentError('already_paid', "To'langan buyurtmani bekor qilib bo'lmaydi.", 400);
    }
    const nowIso = new Date().toISOString();
    transaction.update(ref, {
      status: 'rejected',
      reviewedBy: adminUid,
      reviewedAt: nowIso,
      rejectReason: String(reason || '').trim().slice(0, 300),
      updatedAt: nowIso,
    });
    return { status: 'rejected' as const };
  });
}
