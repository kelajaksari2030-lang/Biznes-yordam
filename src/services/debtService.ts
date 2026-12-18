/**
 * BESTO — Qarz daftari xizmati
 * Har bir foydalanuvchining qarz yozuvlari: users/{uid}/debts/{debtId}
 */

import {
  collection,
  doc,
  getDocs,
  setDoc,
  deleteDoc,
  query,
  orderBy,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, logFirestoreOp, sanitizeFirestorePayload } from './firebase';
import { Debt, DebtInput, DebtStats } from '../types/debts';
import { readScopedCache, writeScopedCache } from '../utils/userCache';
import { getTodayTashkentDateKey } from '../utils/tashkentDate';

const CACHE_KEY = 'debts';

export function debtRemaining(debt: Pick<Debt, 'amount' | 'paidAmount'>): number {
  const remaining = (Number(debt.amount) || 0) - (Number(debt.paidAmount) || 0);
  return remaining > 0 ? remaining : 0;
}

export function isDebtPaid(debt: Pick<Debt, 'amount' | 'paidAmount'>): boolean {
  return debtRemaining(debt) <= 0;
}

export function isDebtOverdue(debt: Pick<Debt, 'amount' | 'paidAmount' | 'dueDate'>, today?: string): boolean {
  if (isDebtPaid(debt)) return false;
  if (!debt.dueDate) return false;
  const todayKey = today || getTodayTashkentDateKey();
  return debt.dueDate.slice(0, 10) < todayKey;
}

export function validateDebtInput(input: Partial<DebtInput>): { isValid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!input.customerName || !input.customerName.trim()) {
    errors.push("Mijoz ismi kiritilishi shart");
  } else if (input.customerName.trim().length > 120) {
    errors.push("Mijoz ismi 120 belgidan oshmasligi kerak");
  }

  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    errors.push("Qarz summasi 0 dan katta bo'lishi shart");
  }

  const paid = input.paidAmount === undefined ? 0 : Number(input.paidAmount);
  if (!Number.isFinite(paid) || paid < 0) {
    errors.push("To'langan summa manfiy bo'lishi mumkin emas");
  } else if (Number.isFinite(amount) && paid > amount) {
    errors.push("To'langan summa qarz summasidan oshmasligi kerak");
  }

  if (input.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) {
    errors.push("Qaytarish sanasi noto'g'ri kiritildi");
  }

  return { isValid: errors.length === 0, errors };
}

export function calculateDebtStats(debts: Debt[], today?: string): DebtStats {
  const stats: DebtStats = {
    totalAmount: 0,
    totalPaid: 0,
    totalRemaining: 0,
    activeCount: 0,
    overdueCount: 0,
    overdueRemaining: 0,
  };

  for (const debt of debts) {
    const amount = Number(debt.amount) || 0;
    const paid = Math.min(amount, Math.max(0, Number(debt.paidAmount) || 0));
    const remaining = debtRemaining(debt);

    stats.totalAmount += amount;
    stats.totalPaid += paid;
    stats.totalRemaining += remaining;

    if (remaining > 0) {
      stats.activeCount += 1;
      if (isDebtOverdue(debt, today)) {
        stats.overdueCount += 1;
        stats.overdueRemaining += remaining;
      }
    }
  }

  return stats;
}

function formatSom(value: number): string {
  return Math.round(value || 0).toLocaleString('uz-UZ').replace(/,/g, ' ');
}

/** Mijozga yuborish uchun eslatma matni */
export function buildDebtReminderText(debt: Pick<Debt, 'customerName' | 'amount' | 'paidAmount' | 'dueDate' | 'note'>, shopName?: string): string {
  const remaining = debtRemaining({ amount: debt.amount, paidAmount: debt.paidAmount });
  const lines: string[] = [];
  lines.push(`Assalomu alaykum, ${debt.customerName}!`);
  lines.push(`Sizda ${formatSom(remaining)} so'm qarz qoldi.`);
  if (debt.dueDate) {
    const [y, m, d] = debt.dueDate.split('-');
    lines.push(`Qaytarish sanasi: ${d}.${m}.${y}`);
  }
  if (debt.note && debt.note.trim()) {
    lines.push(`Izoh: ${debt.note.trim()}`);
  }
  lines.push('Iltimos, imkon bo\'lsa to\'lab qo\'ying. Rahmat!');
  if (shopName && shopName.trim()) {
    lines.push(`— ${shopName.trim()}`);
  }
  return lines.join('\n');
}

/** Telegram share havolasi (matnni mijozga yuborish uchun) */
export function buildTelegramShareUrl(text: string, url: string = 'https://biznesyordam-58j9.onrender.com'): string {
  return `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
}

export async function getDebts(userId: string): Promise<Debt[]> {
  if (!userId || !userId.trim()) return [];

  const collectionPath = `users/${userId}/debts`;
  logFirestoreOp(OperationType.LIST, collectionPath);

  try {
    const colRef = collection(db, 'users', userId, 'debts');
    const q = query(colRef, orderBy('createdAt', 'desc'));
    const snap = await getDocs(q);

    const debts: Debt[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        userId,
        customerName: data.customerName || '',
        phone: data.phone || '',
        amount: Number(data.amount) || 0,
        paidAmount: Number(data.paidAmount) || 0,
        dueDate: data.dueDate || '',
        note: data.note || '',
        createdAt: data.createdAt || new Date().toISOString(),
        updatedAt: data.updatedAt || new Date().toISOString(),
      };
    });

    writeScopedCache(CACHE_KEY, userId, debts);
    return debts;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionPath);
    const cached = readScopedCache<Debt[]>(CACHE_KEY, userId);
    return Array.isArray(cached) ? cached : [];
  }
}

export async function saveDebt(userId: string, input: DebtInput, debtId?: string): Promise<Debt> {
  if (!userId || !userId.trim()) {
    throw new Error("Foydalanuvchi identifikatori (userId) mavjud emas.");
  }

  const validation = validateDebtInput(input);
  if (!validation.isValid) {
    throw new Error(validation.errors.join('. '));
  }

  const id = debtId || `debt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const nowIso = new Date().toISOString();
  const amount = Number(input.amount) || 0;
  const paidAmount = Math.min(amount, Math.max(0, Number(input.paidAmount) || 0));

  const record: Debt = {
    id,
    userId,
    customerName: input.customerName.trim(),
    phone: (input.phone || '').trim(),
    amount,
    paidAmount,
    dueDate: (input.dueDate || '').trim(),
    note: (input.note || '').trim(),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const docPath = `users/${userId}/debts/${id}`;
  logFirestoreOp(OperationType.WRITE, docPath);

  try {
    const docRef = doc(db, 'users', userId, 'debts', id);
    await setDoc(docRef, sanitizeFirestorePayload({ ...record }), { merge: true });
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
    throw error;
  }
}

/** Qarzga to'lov qo'shish */
export async function recordDebtPayment(userId: string, debt: Debt, payment: number): Promise<Debt> {
  const add = Number(payment);
  if (!Number.isFinite(add) || add <= 0) {
    throw new Error("To'lov summasi 0 dan katta bo'lishi shart");
  }
  const remaining = debtRemaining(debt);
  if (add > remaining) {
    throw new Error(`To'lov qoldiqdan (${formatSom(remaining)} so'm) oshmasligi kerak`);
  }

  const updated: Debt = {
    ...debt,
    paidAmount: Math.min(debt.amount, (Number(debt.paidAmount) || 0) + add),
    updatedAt: new Date().toISOString(),
  };

  const docPath = `users/${userId}/debts/${debt.id}`;
  logFirestoreOp(OperationType.WRITE, docPath);

  try {
    const docRef = doc(db, 'users', userId, 'debts', debt.id);
    await setDoc(docRef, sanitizeFirestorePayload({ ...updated }), { merge: true });
    return updated;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
    throw error;
  }
}

export async function deleteDebt(userId: string, debtId: string): Promise<void> {
  if (!userId || !debtId) return;
  const docPath = `users/${userId}/debts/${debtId}`;
  logFirestoreOp(OperationType.DELETE, docPath);

  try {
    const docRef = doc(db, 'users', userId, 'debts', debtId);
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
    throw error;
  }
}
