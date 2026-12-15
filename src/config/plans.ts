/**
 * BiznesYordam - Centralized Plan Entitlements Configuration
 * Defines Free, Pro, and Ultra plan tiers and authoritative limits
 */

export type SimulatedTier = 'admin' | 'free' | 'pro' | 'ultra';

/**
 * Admin rights come only from the Firebase ID token custom claim `admin: true`.
 * Email addresses are never an authorization source.
 */
export function isAdminUser(claims?: Record<string, unknown> | null): boolean {
  return claims?.admin === true;
}

export interface PlanEntitlements {
  id: 'free' | 'pro' | 'ultra' | 'admin';
  name: string;
  badge: string;
  priceMonthlySom: number;
  priceLabel: string;
  dailyAdLimit: number;
  customTemplateLimit: number;
  description: string;
  isPopular?: boolean;
  features: string[];
}

export const ADMIN_PLAN: PlanEntitlements = {
  id: 'admin',
  name: 'Admin (Cheksiz)',
  badge: 'Admin',
  priceMonthlySom: 0,
  priceLabel: '0 so\'m (Admin)',
  dailyAdLimit: 999999,
  customTemplateLimit: 999999,
  description: 'Barcha Pro va Ultra imkoniyatlariga to\'liq va cheksiz kirish',
  features: [
    'Cheksiz kunlik reklama matnlari',
    'Cheksiz shaxsiy javob shablonlari',
    'Barcha Pro va Ultra eksklyuziv modullarga ruxsat',
    'CRM, Ombor, Savdo va Moliya modullariga to\'liq kirish',
  ],
};

export const PLANS: Record<'free' | 'pro' | 'ultra', PlanEntitlements> = {
  free: {
    id: 'free',
    name: 'Bepul (Free)',
    badge: 'Boshlang\'ich',
    priceMonthlySom: 0,
    priceLabel: '0 so\'m / oy',
    dailyAdLimit: 5,
    customTemplateLimit: 3,
    description: 'Yangi ish boshlagan va sinovdan o\'tkazayotgan tadbirkorlar uchun',
    features: [
      'Savdo, Ombor va Kassa (Sotdim) — cheksiz',
      'Qarz daftari va CRM mijozlar bazasi',
      'Kunlik Telegram hisobot va ombor ogohlantirishi',
      'Foyda va marja kalkulyatori (to\'liq hisob)',
      'Telegram va Instagram uchun reklama matnlari',
      'Kunlik 5 ta AI reklama matni',
      '3 tagacha shaxsiy javob shabloni',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    badge: 'Eng ommabop',
    priceMonthlySom: 79000,
    priceLabel: '79 000 so\'m / oy',
    dailyAdLimit: 50,
    customTemplateLimit: 25,
    description: 'Faol savdo qiluvchi va kunlik mijozlar oqimiga ega do\'konlar uchun',
    isPopular: true,
    features: [
      'Bepul tarifdagi barcha imkoniyatlar',
      'Kunlik 50 ta AI reklama matni',
      '25 tagacha shaxsiy javob shabloni',
      'Moliya hisobotini CSV/Excel eksport qilish',
      'Qo\'shimcha modullar: Filiallar, Shtrix-kod, Keshbek, Javoblar, AI Diagnostika',
      'Barcha reklama uslublari (aksiya, muammo-yechim, xaridorlar tanlovi)',
    ],
  },
  ultra: {
    id: 'ultra',
    name: 'Ultra',
    badge: 'Maksimal imkoniyat',
    priceMonthlySom: 189000,
    priceLabel: '189 000 so\'m / oy',
    dailyAdLimit: 200,
    customTemplateLimit: 100,
    description: 'Katta tovar aylanmasiga ega brendlar, agentliklar va jamoalar uchun',
    features: [
      'Pro tarifdagi barcha imkoniyatlar',
      'Kunlik 200 ta AI reklama matni',
      '100+ shaxsiy javob shabloni',
      'AI Biznes prognozi: 30 kunlik savdo, ombor va kassa tahlili',
      'Yangi funksiyalarga birinchi bo\'lib kirish',
      'Shaxsiy konsultant bilan bog\'lanish imkoniyati',
    ],
  },
};

export const DEFAULT_PLAN = PLANS.free;

/**
 * Authoritatively determines whether a given plan tier is entitled to export financial reports to CSV.
 * - Free: false (blocked)
 * - Pro: true (allowed)
 * - Ultra: true (allowed)
 * - Admin: true (allowed)
 */
export function canExportFinancialReports(planId?: string | null): boolean {
  if (!planId) return false;
  return planId === 'pro' || planId === 'ultra' || planId === 'admin';
}

/**
 * Authoritatively determines whether a given plan tier is entitled to the Ultra Business Forecast module.
 * - Free: false (blocked)
 * - Pro: false (blocked)
 * - Ultra: true (allowed)
 * - Admin: true (allowed)
 */
export function canAccessBusinessForecast(planId?: string | null): boolean {
  if (!planId) return false;
  return planId === 'ultra' || planId === 'admin';
}


