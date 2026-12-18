/**
 * BESTO — Telegram hisobot matnlari (backend)
 * Sof funksiyalar: sana, kunlik hisobot va ombor ogohlantirishi matni.
 */

export interface ReportOrder {
  status?: string;
  createdAt?: string;
  totalAmount?: number;
  totalProfit?: number;
  paymentStatus?: string;
  paidAmount?: number;
}

export interface ReportProduct {
  name?: string;
  quantity?: number;
  minStockAlert?: number;
  unit?: string;
}

const TASHKENT_TZ = 'Asia/Tashkent';

/** Toshkent vaqti bo'yicha sana (YYYY-MM-DD) va vaqt (HH:MM) */
export function getTashkentClock(now: Date = new Date()): { dateKey: string; time: string; minutes: number } {
  const dateKey = new Intl.DateTimeFormat('en-CA', { timeZone: TASHKENT_TZ }).format(now);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: TASHKENT_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
  const [h, m] = time.split(':').map((x) => Number(x));
  return { dateKey, time, minutes: (h || 0) * 60 + (m || 0) };
}

/** ISO sana yoki Timestamp qiymatini Toshkent kalendar sanasiga (YYYY-MM-DD) aylantiradi. */
export function toTashkentDateKey(value: unknown): string {
  if (value && typeof value === 'object' && typeof (value as any).toDate === 'function') {
    const dt = (value as any).toDate();
    if (dt instanceof Date && !Number.isNaN(dt.getTime())) return getTashkentClock(dt).dateKey;
  }
  if (typeof value === 'string') {
    const raw = value.trim();
    if (!raw) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    const dt = new Date(raw);
    if (!Number.isNaN(dt.getTime())) return getTashkentClock(dt).dateKey;
    return raw.slice(0, 10);
  }
  if (typeof value === 'number') {
    const dt = new Date(value);
    if (!Number.isNaN(dt.getTime())) return getTashkentClock(dt).dateKey;
  }
  return '';
}

/** "YYYY-MM-DD" sanasiga kun qo'shish yoki ayirish */
export function shiftDateKey(dateKey: string, days: number): string {
  const [y, m, d] = (dateKey || '').split('-').map((x) => Number(x));
  if (!y || !m || !d) return dateKey;
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function formatReportDate(dateKey: string): string {
  const parts = (dateKey || '').split('-');
  if (parts.length !== 3) return dateKey || '';
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

function formatSom(value: number): string {
  return Math.round(value || 0).toLocaleString('uz-UZ').replace(/,/g, ' ');
}

/** Kunlik hisobot matni: savdo, foyda, nasiya va kam qolgan tovarlar */
export function buildDailyReportText(params: {
  dateKey: string;
  companyName?: string;
  orders?: ReportOrder[];
  products?: ReportProduct[];
}): string {
  const dateKey = params.dateKey;
  const orders = Array.isArray(params.orders) ? params.orders : [];
  const products = Array.isArray(params.products) ? params.products : [];

  let orderCount = 0;
  let revenue = 0;
  let profit = 0;
  let unpaid = 0;

  for (const order of orders) {
    if (!order || order.status === 'cancelled') continue;
    const orderDate = toTashkentDateKey(order.createdAt);
    if (orderDate !== dateKey) continue;

    orderCount += 1;
    revenue += Number(order.totalAmount) || 0;
    profit += Number(order.totalProfit) || 0;

    if (order.paymentStatus !== 'paid') {
      const paid = Number(order.paidAmount) || 0;
      const rest = (Number(order.totalAmount) || 0) - paid;
      if (rest > 0) unpaid += rest;
    }
  }

  const lowStock = products.filter((p) => {
    const qty = Number(p?.quantity) || 0;
    return qty <= 0 || qty <= (Number(p?.minStockAlert) || 0);
  });

  const lines: string[] = [];
  lines.push('📊 BESTO — Kunlik hisobot');
  lines.push(`📅 ${formatReportDate(dateKey)}`);
  if (params.companyName && String(params.companyName).trim()) {
    lines.push(`🏪 «${String(params.companyName).trim()}»`);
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
    lowStock.slice(0, 8).forEach((p) => {
      lines.push(`• ${p.name || 'Tovar'} — ${Number(p.quantity) || 0} ${p.unit || 'dona'}`);
    });
    if (lowStock.length > 8) {
      lines.push(`• ... yana ${lowStock.length - 8} ta`);
    }
  }

  if (orderCount === 0 && lowStock.length === 0) {
    lines.push('');
    lines.push('Bugun hali savdo kiritilmagan.');
  }

  return lines.join('\n');
}

/** Ombor ogohlantirishi matni (kam qolgan tovarlar bo'lmasa null) */
export function buildLowStockText(products: ReportProduct[]): string | null {
  const lowStock = (Array.isArray(products) ? products : []).filter((p) => {
    const qty = Number(p?.quantity) || 0;
    return qty <= 0 || qty <= (Number(p?.minStockAlert) || 0);
  });

  if (lowStock.length === 0) return null;

  const lines: string[] = [];
  lines.push(`⚠️ BESTO — Ombor ogohlantirishi`);
  lines.push(`${lowStock.length} ta tovar kam qoldi:`);
  lowStock.slice(0, 8).forEach((p) => {
    const qty = Number(p.quantity) || 0;
    const qtyLabel = qty <= 0 ? 'tugagan' : `${qty} ${p.unit || 'dona'}`;
    lines.push(`• ${p.name || 'Tovar'} — ${qtyLabel}`);
  });
  if (lowStock.length > 8) {
    lines.push(`• ... yana ${lowStock.length - 8} ta`);
  }
  lines.push('');
  lines.push("Iltimos, omborni to'ldiring.");
  return lines.join('\n');
}
