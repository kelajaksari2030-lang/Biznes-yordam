/**
 * BESTO — Qarz daftari (nasiya) types
 */

export interface Debt {
  id: string;
  userId: string;
  customerName: string;
  phone: string;
  amount: number; // Jami qarz summasi (so'm)
  paidAmount: number; // To'langan qism
  dueDate: string; // YYYY-MM-DD yoki bo'sh
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface DebtInput {
  customerName: string;
  phone?: string;
  amount: number;
  paidAmount?: number;
  dueDate?: string;
  note?: string;
}

export interface DebtStats {
  totalAmount: number;
  totalPaid: number;
  totalRemaining: number;
  activeCount: number;
  overdueCount: number;
  overdueRemaining: number;
}
