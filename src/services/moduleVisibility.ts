/**
 * BESTO — Optional (extra) module visibility
 *
 * Some modules are hidden from the menus by default to keep the workspace clean.
 * A user can turn them on in Settings → "Qo'shimcha modullar".
 * Extra modules are available on paid plans only:
 *  - Pro+ : Filiallar, Shtrix-kod, Keshbek, Javoblar, AI Diagnostika
 *  - Ultra: Biznes prognozi
 */

import { useSyncExternalStore } from 'react';
import { getAppSettings } from './settingsService';
import type { ToolType } from '../types';

export type ExtraModuleId =
  | 'multi-branch'
  | 'barcode-print'
  | 'loyalty'
  | 'reply-templates'
  | 'business-diagnostics'
  | 'business-forecast';

export interface ExtraModuleDef {
  id: ExtraModuleId;
  label: string;
  description: string;
  plan: 'pro' | 'ultra';
}

export const EXTRA_MODULES: ExtraModuleDef[] = [
  {
    id: 'multi-branch',
    label: 'Filiallar & Omborlar',
    description: "Bir nechta filial, ombor va tovar ko'chirish",
    plan: 'pro',
  },
  {
    id: 'barcode-print',
    label: 'Shtrix-kod & Print',
    description: 'EAN-13 shtrix-kod va termoprinter etiketkalari',
    plan: 'pro',
  },
  {
    id: 'loyalty',
    label: 'Keshbek & Sadoqat',
    description: 'Mijozlarga keshbek ballari va darajalar',
    plan: 'pro',
  },
  {
    id: 'reply-templates',
    label: 'Mijozlarga javoblar',
    description: 'Tayyor javob andozalari kutubxonasi',
    plan: 'pro',
  },
  {
    id: 'business-diagnostics',
    label: 'AI Diagnostika',
    description: 'Biznes auditi va 7 kunlik amaliy reja',
    plan: 'pro',
  },
  {
    id: 'business-forecast',
    label: 'Biznes prognozi',
    description: '30 kunlik savdo, ombor va kassa prognozi',
    plan: 'ultra',
  },
];

const EXTRA_IDS = EXTRA_MODULES.map((m) => m.id);
const STORAGE_KEY = 'besto_extra_modules';

function normalize(input: unknown): ExtraModuleId[] {
  if (!Array.isArray(input)) return [];
  return EXTRA_IDS.filter((id) => input.includes(id));
}

function readStored(): ExtraModuleId[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    return normalize(JSON.parse(raw));
  } catch {
    return [];
  }
}

function sameList(a: ExtraModuleId[], b: ExtraModuleId[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

let enabledModules: ExtraModuleId[] = readStored();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore listener error
    }
  });
}

export function getEnabledExtraModules(): ExtraModuleId[] {
  return enabledModules;
}

export function setEnabledExtraModules(input: unknown): void {
  const next = normalize(input);
  if (sameList(next, enabledModules)) return;
  enabledModules = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // storage safety
  }
  emit();
}

export function subscribeExtraModules(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React hook: currently enabled extra module ids */
export function useExtraModules(): ExtraModuleId[] {
  return useSyncExternalStore(subscribeExtraModules, getEnabledExtraModules, getEnabledExtraModules);
}

let syncedUid: string | null = null;

/** Load the user's enabled extra modules from Firestore (once per user session). */
export async function syncExtraModulesFromProfile(userId: string): Promise<void> {
  if (!userId) {
    syncedUid = null;
    setEnabledExtraModules([]);
    return;
  }
  if (syncedUid === userId) return;
  syncedUid = userId;
  try {
    const settings = await getAppSettings(userId);
    setEnabledExtraModules((settings as any).enabledExtraModules);
  } catch {
    // keep whatever is stored locally
  }
}

export function isOptionalModuleId(id: string): id is ExtraModuleId {
  return (EXTRA_IDS as string[]).includes(id);
}

/** Plan check: can this plan use the extra module? */
export function canUseExtraModule(id: ExtraModuleId, planId?: string | null): boolean {
  if (planId === 'admin') return true;
  const def = EXTRA_MODULES.find((m) => m.id === id);
  if (!def) return true;
  if (def.plan === 'ultra') return planId === 'ultra';
  return planId === 'pro' || planId === 'ultra';
}

/** Should a tab appear in menus/hubs for this user? Core modules are always visible. */
export function isTabVisible(
  id: ToolType | string,
  enabled: ExtraModuleId[],
  planId?: string | null
): boolean {
  if (!isOptionalModuleId(id)) return true;
  if (!enabled.includes(id)) return false;
  return canUseExtraModule(id, planId);
}
