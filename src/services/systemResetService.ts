/**
 * BESTO — System memory reset service
 * Lets a user wipe wrongly entered data and start fresh.
 * Deletes the user's operational business documents from Firestore
 * and clears all device-side BESTO memory (caches, drafts, plans, history).
 */

import { collection, getDocs, writeBatch } from 'firebase/firestore';
import { db, logFirestoreOp, OperationType } from './firebase';
import { clearAllUserBusinessCaches } from '../utils/userCache';

/** User-owned collections that hold operational data / history. */
export const RESETTABLE_COLLECTIONS = [
  'customers',
  'debts',
  'products',
  'orders',
  'transactions',
  'suppliers',
  'purchaseOrders',
  'staff',
  'shifts',
  'branches',
  'warehouses',
  'transfers',
  'loyaltyLedger',
  'adDrafts',
  'calculations',
  'customTemplates',
  'businessProfile',
] as const;

export interface ResetSystemResult {
  deletedDocs: number;
  failedCollections: string[];
  localCleared: boolean;
}

/** Clears all BESTO-related local memory on this device (keeps unrelated keys). */
export function clearLocalSystemMemory(): void {
  clearAllUserBusinessCaches();
  if (typeof window === 'undefined') return;

  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && (key.startsWith('besto_') || key.startsWith('biznes_'))) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.localStorage.removeItem(key);
    }

    const sessionKeys: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const key = window.sessionStorage.key(i);
      if (key && (key.startsWith('besto_') || key.startsWith('biznes_') || key === 'ad_generator_preset')) {
        sessionKeys.push(key);
      }
    }
    for (const key of sessionKeys) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Storage access can be blocked; the Firestore reset still applies.
  }
}

export async function resetSystemMemory(userId: string): Promise<ResetSystemResult> {
  const result: ResetSystemResult = {
    deletedDocs: 0,
    failedCollections: [],
    localCleared: false,
  };

  const uid = (userId || '').trim();
  if (uid) {
    for (const colName of RESETTABLE_COLLECTIONS) {
      const colPath = `users/${uid}/${colName}`;
      try {
        logFirestoreOp(OperationType.LIST, colPath);
        const snap = await getDocs(collection(db, 'users', uid, colName));
        const docs = snap.docs;

        // Orders whose stock was deducted cannot be deleted directly by rules.
        // Release the stock flag first, then delete them with everything else.
        if (colName === 'orders') {
          const lockedDocs = docs.filter((d) => d.data()?.stockDeducted === true);
          for (let i = 0; i < lockedDocs.length; i += 400) {
            const batch = writeBatch(db);
            lockedDocs.slice(i, i + 400).forEach((d) => batch.update(d.ref, { stockDeducted: false }));
            await batch.commit();
          }
        }

        for (let i = 0; i < docs.length; i += 400) {
          const chunk = docs.slice(i, i + 400);
          const batch = writeBatch(db);
          chunk.forEach((d) => batch.delete(d.ref));
          await batch.commit();
          result.deletedDocs += chunk.length;
        }
      } catch (err) {
        console.error(`[SystemReset] Failed to clear collection ${colPath}:`, err);
        result.failedCollections.push(colName);
      }
    }
  }

  clearLocalSystemMemory();
  result.localCleared = true;
  return result;
}
