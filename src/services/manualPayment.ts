/**
 * BESTO — Karta orqali qo'lda to'lov xizmati (frontend)
 * Backend API bilan ishlash: buyurtma yaratish, chek yuborish, holatni tekshirish,
 * admin sozlamalari va buyurtmalarni tasdiqlash.
 */

import { getBackendBaseUrl } from './payment';
import { BACKEND_URL_NOT_CONFIGURED_MESSAGE } from './backendConfig';

export interface ManualPaymentConfig {
  cardNumber: string;
  cardOwner: string;
  configured: boolean;
  telegramBotUsername: string;
}

export interface CreatedManualOrder {
  orderId: string;
  code: string;
  amount: number;
  plan: 'pro' | 'ultra';
  cardNumber: string;
  cardOwner: string;
}

export type ManualOrderStatus = 'awaiting_receipt' | 'pending_review' | 'paid' | 'rejected';

export interface ManualOrder {
  orderId: string;
  code: string;
  userId: string;
  userEmail: string | null;
  plan: 'pro' | 'ultra';
  amount: number;
  status: ManualOrderStatus;
  createdAt: string;
  receiptNote: string;
  receiptSubmittedAt: string;
  reviewedAt: string;
  rejectReason: string;
}

export interface AdminManualConfig {
  cardNumber: string;
  cardOwner: string;
  adminTelegramChatId: string;
  detectedTelegramChatId: string;
  detectedTelegramUsername: string;
  telegramBotConfigured: boolean;
}

async function apiRequest<T>(
  path: string,
  token: string,
  options?: { method?: 'GET' | 'POST'; body?: unknown }
): Promise<T> {
  const baseUrl = getBackendBaseUrl();
  if (!baseUrl) {
    throw new Error(BACKEND_URL_NOT_CONFIGURED_MESSAGE);
  }
  const url = `${baseUrl}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: options?.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new Error("Serverga ulanib bo'lmadi. Internetni tekshirib, qayta urinib ko'ring.");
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

export async function getManualPaymentConfig(token: string): Promise<ManualPaymentConfig> {
  const data = await apiRequest<any>('/api/payment/manual/config', token);
  return {
    cardNumber: data.cardNumber || '',
    cardOwner: data.cardOwner || '',
    configured: Boolean(data.configured),
    telegramBotUsername: data.telegramBotUsername || 'Bestouzbbot',
  };
}

export async function createManualOrder(plan: 'pro' | 'ultra', token: string): Promise<CreatedManualOrder> {
  const data = await apiRequest<any>('/api/payment/manual/create-order', token, {
    method: 'POST',
    body: { plan },
  });
  return {
    orderId: data.orderId,
    code: data.code,
    amount: Number(data.amount),
    plan: data.plan === 'ultra' ? 'ultra' : 'pro',
    cardNumber: data.cardNumber || '',
    cardOwner: data.cardOwner || '',
  };
}

export async function submitManualReceipt(
  orderId: string,
  payload: { note: string; screenshotDataUrl?: string },
  token: string
): Promise<{ status: ManualOrderStatus; telegramSent: boolean; code: string }> {
  const data = await apiRequest<any>('/api/payment/manual/receipt', token, {
    method: 'POST',
    body: { orderId, ...payload },
  });
  return { status: data.status, telegramSent: Boolean(data.telegramSent), code: data.code || '' };
}

export async function getManualOrderStatus(
  orderId: string,
  token: string
): Promise<{ status: ManualOrderStatus; plan: 'pro' | 'ultra'; code: string }> {
  const data = await apiRequest<any>(`/api/payment/manual/status/${encodeURIComponent(orderId)}`, token);
  return {
    status: data.status,
    plan: data.plan === 'ultra' ? 'ultra' : 'pro',
    code: data.code || '',
  };
}

// ---------------- Admin ----------------

export async function adminGetManualConfig(token: string): Promise<AdminManualConfig> {
  const data = await apiRequest<any>('/api/admin/payment/manual/config', token);
  return {
    cardNumber: data.cardNumber || '',
    cardOwner: data.cardOwner || '',
    adminTelegramChatId: data.adminTelegramChatId || '',
    detectedTelegramChatId: data.detectedTelegramChatId || '',
    detectedTelegramUsername: data.detectedTelegramUsername || '',
    telegramBotConfigured: Boolean(data.telegramBotConfigured),
  };
}

export async function adminSaveManualConfig(
  token: string,
  payload: { cardNumber: string; cardOwner: string; adminTelegramChatId: string }
): Promise<{ cardNumber: string; cardOwner: string; adminTelegramChatId: string }> {
  const data = await apiRequest<any>('/api/admin/payment/manual/config', token, {
    method: 'POST',
    body: payload,
  });
  return {
    cardNumber: data.cardNumber || '',
    cardOwner: data.cardOwner || '',
    adminTelegramChatId: data.adminTelegramChatId || '',
  };
}

export async function adminListManualOrders(token: string): Promise<ManualOrder[]> {
  const data = await apiRequest<any>('/api/admin/payment/manual/orders', token);
  return Array.isArray(data.orders) ? data.orders : [];
}

export async function adminApproveManualOrder(token: string, orderId: string): Promise<void> {
  await apiRequest<any>(`/api/admin/payment/manual/orders/${encodeURIComponent(orderId)}/approve`, token, {
    method: 'POST',
  });
}

export async function adminRejectManualOrder(token: string, orderId: string, reason?: string): Promise<void> {
  await apiRequest<any>(`/api/admin/payment/manual/orders/${encodeURIComponent(orderId)}/reject`, token, {
    method: 'POST',
    body: { reason: reason || '' },
  });
}

export function formatSom(amount: number): string {
  return `${Math.round(Number(amount) || 0).toLocaleString('en-US').replace(/,/g, ' ')} so'm`;
}

/**
 * Telefon skrinshotini kichik JPEG ga siqadi — Telegramga va serverga yengil yuborish uchun.
 */
export function compressImageToDataUrl(file: File, maxSize = 1280, quality = 0.72): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error("Faqat rasm faylini tanlang (JPG, PNG)."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Rasmni o'qib bo'lmadi."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Rasmni ochib bo'lmadi."));
      img.onload = () => {
        try {
          const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error("Rasmni tayyorlab bo'lmadi."));
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch {
          reject(new Error("Rasmni tayyorlab bo'lmadi."));
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}
