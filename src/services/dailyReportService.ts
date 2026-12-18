/**
 * BESTO — Kunlik hisobot xizmati
 * Bugungi savdo, foyda, nasiya va kam qolgan tovarlar bo'yicha matn tuzadi.
 * Matnni Telegram yoki boshqa ilovaga 1 bosishda yuborish mumkin.
 */

import { Order } from '../types/business';
import { Product } from '../types/inventory';
import { getTashkentDateKey, getTodayTashkentDateKey } from '../utils/tashkentDate';

export interface DailyReportInput {
  companyName?: string;
  orders: Order[];
  products: Product[];
  date?: string; // YYYY-MM-DD (Toshkent vaqti)
}

export interface DailyReport {
  date: string;
  dateLabel: string;
  orderCount: number;
  revenue: number;
  profit: number;
  unpaid: number;
  lowStockCount: number;
  lowStock: { name: string; quantity: number; unit: string }[];
  text: string;
}

function formatSom(value: number): string {
  return Math.round(value || 0).toLocaleString('uz-UZ').replace(/,/g, ' ');
}

/** Toshkent vaqti bo'yicha bugungi sana (YYYY-MM-DD) */
export function getTodayTashkentDate(): string {
  try {
    return getTodayTashkentDateKey();
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function formatReportDate(dateKey: string): string {
  const parts = (dateKey || '').split('-');
  if (parts.length !== 3) return dateKey || '';
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

export function buildDailyReport(input: DailyReportInput): DailyReport {
  const date = input.date || getTodayTashkentDate();
  const orders = Array.isArray(input.orders) ? input.orders : [];
  const products = Array.isArray(input.products) ? input.products : [];

  let orderCount = 0;
  let revenue = 0;
  let profit = 0;
  let unpaid = 0;

  for (const order of orders) {
    if (order.status === 'cancelled') continue;
    const orderDate = order.createdAt ? getTashkentDateKey(order.createdAt) : '';
    if (orderDate !== date) continue;

    orderCount += 1;
    revenue += Number(order.totalAmount) || 0;
    profit += Number(order.totalProfit) || 0;

    if (order.paymentStatus !== 'paid') {
      const paid = Number(order.paidAmount) || 0;
      const rest = (Number(order.totalAmount) || 0) - paid;
      if (rest > 0) unpaid += rest;
    }
  }

  const lowStock = products
    .filter((p) => {
      const qty = Number(p.quantity) || 0;
      return qty <= 0 || qty <= (Number(p.minStockAlert) || 0);
    })
    .map((p) => ({
      name: p.name,
      quantity: Number(p.quantity) || 0,
      unit: p.unit || 'dona',
    }));

  const dateLabel = formatReportDate(date);
  const lines: string[] = [];
  lines.push(`📊 BESTO — Kunlik hisobot`);
  lines.push(`📅 ${dateLabel}`);
  if (input.companyName && input.companyName.trim()) {
    lines.push(`🏪 «${input.companyName.trim()}»`);
  }
  lines.push('');
  lines.push(`💰 Savdo: ${formatSom(revenue)} so'm (${orderCount} ta)`);
  lines.push(`📈 Sof foyda: ${formatSom(profit)} so'm`);
  if (unpaid > 0) {
    lines.push(`🧾 Nasiya: ${formatSom(unpaid)} so'm`);
  }

  if (lowStock.length > 0) {
    lines.push('');
    lines.push(`⚠️ Kam qolgan tovarlar (${lowStock.length} ta):`);
    lowStock.slice(0, 8).forEach((item) => {
      lines.push(`• ${item.name} — ${item.quantity} ${item.unit}`);
    });
    if (lowStock.length > 8) {
      lines.push(`• ... yana ${lowStock.length - 8} ta`);
    }
  }

  if (orderCount === 0 && lowStock.length === 0) {
    lines.push('');
    lines.push(`Bugun hali savdo kiritilmagan.`);
  }

  return {
    date,
    dateLabel,
    orderCount,
    revenue,
    profit,
    unpaid,
    lowStockCount: lowStock.length,
    lowStock,
    text: lines.join('\n'),
  };
}
