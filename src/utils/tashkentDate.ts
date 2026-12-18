/**
 * Toshkent (Asia/Tashkent) kalendar sanasi yordamchilari.
 * Kunlik hisobot, moliya va qarz sanalari bir xil mintaqadan foydalanadi.
 */

export const BUSINESS_TIME_ZONE = 'Asia/Tashkent';

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Berilgan sana yoki ISO matnni Toshkent vaqti bo'yicha YYYY-MM-DD ga aylantiradi. */
export function getTashkentDateKey(value: Date | string | number | null | undefined = new Date()): string {
  if (typeof value === 'string' && DATE_KEY_RE.test(value.trim())) {
    return value.trim();
  }
  if (value === null || value === undefined || value === '') return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return typeof value === 'string' ? value.slice(0, 10) : '';
  }
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: BUSINESS_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/** Toshkent vaqti bo'yicha bugungi sana (YYYY-MM-DD). */
export function getTodayTashkentDateKey(): string {
  return getTashkentDateKey(new Date());
}

/** "YYYY-MM-DD" sanasiga kun qo'shish yoki ayirish. */
export function shiftDateKey(dateKey: string, days: number): string {
  const [y, m, d] = (dateKey || '').split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** Shu haftaning dushanbasi (YYYY-MM-DD). */
export function getWeekStartDateKey(dateKey: string): string {
  const [y, m, d] = (dateKey || '').split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

/** Shu oyning birinchi kuni (YYYY-MM-DD). */
export function getMonthStartDateKey(dateKey: string): string {
  return DATE_KEY_RE.test(dateKey || '') ? `${dateKey.slice(0, 7)}-01` : dateKey;
}
