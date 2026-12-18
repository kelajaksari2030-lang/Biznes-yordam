import fs from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';

const projectId = 'demo-biznesyordam-rules';

async function run(): Promise<void> {
  const testEnv = await initializeTestEnvironment({
    projectId,
    firestore: {
      rules: fs.readFileSync('firestore.rules', 'utf8'),
    },
  });

  try {
    await testEnv.clearFirestore();

    const now = Date.now();
    const futureIso = new Date(now + 24 * 60 * 60 * 1000).toISOString();
    const otherFutureIso = new Date(now + 48 * 60 * 60 * 1000).toISOString();
    const validCodeExpiry = Timestamp.fromDate(new Date(now + 5 * 60 * 1000));
    const expiredCodeExpiry = Timestamp.fromDate(new Date(now - 60 * 1000));
    const tooFarCodeExpiry = Timestamp.fromDate(new Date(now + 16 * 60 * 1000));

    const userAOwnedSubcollections: Array<[string, string, Record<string, any>]> = [
      ['settings', 'appConfig', { theme: 'emerald' }],
      ['telegramConfig', 'main', { botTokenConfigured: true, chatId: '111', enabled: true }],
      ['usage', '2026-12-18', { userId: 'user-a', adCount: 1 }],
      ['adDrafts', 'draft-a', { userId: 'user-a', content: 'draft' }],
      ['orders', 'order-a', { userId: 'user-a', status: 'confirmed', paymentStatus: 'unpaid' }],
      ['customers', 'customer-a', { userId: 'user-a', name: 'Customer A' }],
      ['products', 'product-a', { userId: 'user-a', name: 'Product A' }],
      ['transactions', 'tx-a', { userId: 'user-a', type: 'income', amount: 1000, date: '2026-12-18' }],
      ['debts', 'debt-a', { userId: 'user-a', amount: 500 }],
      ['suppliers', 'supplier-a', { userId: 'user-a', name: 'Supplier A' }],
      ['purchaseOrders', 'po-a', { userId: 'user-a', poNumber: 'PO-1' }],
      ['staff', 'staff-a', { userId: 'user-a', name: 'Staff A' }],
      ['shifts', 'shift-a', { userId: 'user-a', staffId: 'staff-a' }],
      ['loyaltyLedger', 'loyalty-a', { userId: 'user-a' }],
      ['branches', 'branch-a', { userId: 'user-a' }],
      ['warehouses', 'warehouse-a', { userId: 'user-a' }],
      ['transfers', 'transfer-a', { userId: 'user-a' }],
    ];

    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'test', 'connection'), { ready: true });
      await setDoc(doc(db, 'users', 'user-a'), {
        uid: 'user-a',
        email: 'a@example.test',
        currentPlan: 'pro',
        subscriptionStatus: 'active',
        planExpiresAt: futureIso,
        createdAt: futureIso,
      });
      await setDoc(doc(db, 'users', 'user-b'), {
        uid: 'user-b',
        email: 'b@example.test',
        currentPlan: 'free',
        subscriptionStatus: 'active',
      });
      await setDoc(doc(db, 'users', 'admin-1'), {
        uid: 'admin-1',
        email: 'admin@example.test',
        currentPlan: 'free',
        subscriptionStatus: 'active',
      });
      for (const [sub, id, data] of userAOwnedSubcollections) {
        await setDoc(doc(db, 'users', 'user-a', sub, id), data);
      }
      await setDoc(doc(db, 'orders', 'order-a'), { userId: 'user-a', status: 'paid' });
      await setDoc(doc(db, 'telegramLinkCodes', 'CODEAAAA'), {
        userId: 'user-a',
        status: 'pending',
        createdAt: Timestamp.now(),
        expiresAt: validCodeExpiry,
      });
      await setDoc(doc(db, 'telegramChats', 'chat-a'), {
        userId: 'user-a',
        chatId: 'chat-a',
        username: 'user_a',
      });
      // Legacy documents that still contain a bot token (must be unreadable by clients).
      await setDoc(doc(db, 'users', 'user-a', 'telegramConfig', 'legacy'), {
        botToken: 'legacy-mock-token-user-a',
        chatId: '111',
        enabled: true,
      });
      await setDoc(doc(db, 'users', 'user-a', 'settings', 'legacy'), {
        theme: 'emerald',
        telegramConfig: { botToken: 'legacy-mock-token-user-a', chatId: '111' },
      });
      // Server-only secret store.
      await setDoc(doc(db, 'telegramSecrets', 'user-a'), {
        botToken: 'mock-secret-token-user-a',
        updatedAt: futureIso,
      });
    });

    const anonDb = testEnv.unauthenticatedContext().firestore();
    const userADb = testEnv.authenticatedContext('user-a').firestore();
    const userBDb = testEnv.authenticatedContext('user-b').firestore();
    const adminDb = testEnv.authenticatedContext('admin-1', { admin: true }).firestore();
    const emailAdminDb = testEnv.authenticatedContext('email-admin-1', {
      email: 'kelajaksari2030@gmail.com',
      email_verified: true,
    }).firestore();

    // --- Anonymous access ---
    await assertFails(getDoc(doc(anonDb, 'test', 'connection')));
    await assertFails(getDoc(doc(anonDb, 'users', 'user-a')));
    await assertFails(getDoc(doc(anonDb, 'telegramLinkCodes', 'CODEAAAA')));
    await assertFails(setDoc(doc(anonDb, 'telegramLinkCodes', 'ANONCODE'), {
      userId: 'user-a',
      status: 'pending',
      createdAt: Timestamp.now(),
      expiresAt: validCodeExpiry,
    }));
    await assertFails(setDoc(doc(anonDb, 'users', 'anon-user'), {
      uid: 'anon-user',
      currentPlan: 'free',
    }));
    console.log('PASS rules: anonymous access is denied');

    // --- User A own profile ---
    await assertSucceeds(getDoc(doc(userADb, 'test', 'connection')));
    await assertSucceeds(getDoc(doc(userADb, 'users', 'user-a')));
    await assertSucceeds(updateDoc(doc(userADb, 'users', 'user-a'), { displayName: 'Owner A' }));

    for (const field of ['currentPlan', 'subscriptionStatus', 'planExpiresAt', 'createdAt']) {
      const value =
        field === 'currentPlan'
          ? 'ultra'
          : field === 'subscriptionStatus'
            ? 'inactive'
            : field === 'planExpiresAt'
              ? otherFutureIso
              : '2020-01-01T00:00:00.000Z';
      await assertFails(updateDoc(doc(userADb, 'users', 'user-a'), { [field]: value }));
    }
    await assertFails(updateDoc(doc(userADb, 'users', 'user-a'), { uid: 'user-b' }));
    await assertFails(deleteDoc(doc(userADb, 'users', 'user-a')));
    console.log('PASS rules: owner can edit profile fields but cannot escalate subscription or delete account');

    // --- User A -> User B IDOR ---
    await assertSucceeds(getDoc(doc(userBDb, 'users', 'user-b')));
    await assertFails(getDoc(doc(userBDb, 'users', 'user-a')));
    await assertFails(getDocs(query(collection(userBDb, 'users'), where('uid', '==', 'user-a'))));
    await assertFails(getDocs(collection(userBDb, 'users')));
    await assertFails(updateDoc(doc(userBDb, 'users', 'user-b'), { currentPlan: 'ultra' }));
    await assertFails(updateDoc(doc(userBDb, 'users', 'user-b'), { subscriptionStatus: 'expired' }));
    await assertFails(updateDoc(doc(userBDb, 'users', 'user-b'), { planExpiresAt: futureIso }));
    await assertFails(updateDoc(doc(userBDb, 'users', 'user-a'), { displayName: 'Hacked' }));
    await assertFails(updateDoc(doc(userBDb, 'users', 'user-a'), { currentPlan: 'ultra' }));
    await assertFails(deleteDoc(doc(userBDb, 'users', 'user-a')));
    console.log('PASS rules: User B cannot read, list, update or delete User A profile');

    // --- User A -> User B subcollection IDOR (settings, telegramConfig, and all modules) ---
    for (const [sub, id] of userAOwnedSubcollections) {
      await assertFails(getDoc(doc(userBDb, 'users', 'user-a', sub, id)));
      await assertFails(getDocs(collection(userBDb, 'users', 'user-a', sub)));
      await assertFails(updateDoc(doc(userBDb, 'users', 'user-a', sub, id), { hacked: true }));
      await assertFails(setDoc(doc(userBDb, 'users', 'user-a', sub, id), { userId: 'user-b', hacked: true }));
      await assertFails(deleteDoc(doc(userBDb, 'users', 'user-a', sub, id)));
    }
    console.log(`PASS rules: User B cannot read/write/delete ${userAOwnedSubcollections.length} User A subcollections (settings, telegramConfig included)`);

    // User B cannot create documents under User A's namespace.
    await assertFails(setDoc(doc(userBDb, 'users', 'user-a', 'customers', 'injected'), { userId: 'user-b' }));
    await assertFails(setDoc(doc(userBDb, 'users', 'user-a', 'settings', 'injected'), { theme: 'dark' }));
    await assertFails(setDoc(doc(userBDb, 'users', 'user-a', 'telegramConfig', 'injected'), { botToken: 'x' }));
    console.log('PASS rules: User B cannot create documents in User A namespace');

    // --- Owner subcollection rules and validation ---
    await assertSucceeds(getDoc(doc(userADb, 'users', 'user-a', 'settings', 'appConfig')));
    await assertSucceeds(getDoc(doc(userADb, 'users', 'user-a', 'telegramConfig', 'main')));
    await assertSucceeds(updateDoc(doc(userADb, 'users', 'user-a', 'settings', 'appConfig'), { theme: 'dark' }));
    await assertSucceeds(updateDoc(doc(userADb, 'users', 'user-a', 'telegramConfig', 'main'), {
      botTokenConfigured: true,
      chatId: '222',
      enabled: true,
    }));
    // Client can never write a bot token into telegramConfig.
    await assertFails(updateDoc(doc(userADb, 'users', 'user-a', 'telegramConfig', 'main'), {
      botToken: 'secret-token-updated',
    }));
    await assertFails(setDoc(doc(userADb, 'users', 'user-a', 'telegramConfig', 'other'), {
      botToken: 'secret-token-injected',
      chatId: '222',
      enabled: true,
    }));
    await assertFails(setDoc(doc(userADb, 'users', 'user-a', 'telegramConfig', 'main'), {
      botToken: 'x'.repeat(257),
      chatId: '222',
      enabled: true,
    }));
    const manyTelegramFields: Record<string, any> = { chatId: '1' };
    for (let i = 0; i < 21; i += 1) manyTelegramFields[`f${i}`] = i;
    await assertFails(setDoc(doc(userADb, 'users', 'user-a', 'telegramConfig', 'other'), manyTelegramFields));
    console.log('PASS rules: client cannot write a Telegram bot token into telegramConfig');

    // Legacy documents with a bot token are not readable by the owner or anyone else.
    await assertFails(getDoc(doc(userADb, 'users', 'user-a', 'telegramConfig', 'legacy')));
    await assertFails(getDoc(doc(userBDb, 'users', 'user-a', 'telegramConfig', 'legacy')));
    await assertFails(getDoc(doc(adminDb, 'users', 'user-a', 'telegramConfig', 'legacy')));
    await assertFails(getDoc(doc(userADb, 'users', 'user-a', 'settings', 'legacy')));
    await assertFails(getDoc(doc(userBDb, 'users', 'user-a', 'settings', 'legacy')));
    console.log('PASS rules: legacy docs that still hold a bot token are not client-readable');

    // Client cannot write a nested telegramConfig.botToken into settings.
    await assertFails(updateDoc(doc(userADb, 'users', 'user-a', 'settings', 'appConfig'), {
      telegramConfig: { botToken: 'secret-token-nested', chatId: '111' },
    }));
    await assertFails(setDoc(doc(userADb, 'users', 'user-a', 'settings', 'with-token'), {
      theme: 'dark',
      telegramConfig: { botToken: 'secret-token-nested', chatId: '111' },
    }));
    await assertSucceeds(updateDoc(doc(userADb, 'users', 'user-a', 'settings', 'appConfig'), {
      telegramConfig: { botTokenConfigured: true, chatId: '111', enabled: true },
    }));
    console.log('PASS rules: client cannot write nested Telegram bot token into settings');

    // Server-only telegramSecrets: no client (owner, other user, admin, anon) can read or write.
    await assertFails(getDoc(doc(userADb, 'telegramSecrets', 'user-a')));
    await assertFails(getDocs(collection(userADb, 'telegramSecrets')));
    await assertFails(getDoc(doc(userBDb, 'telegramSecrets', 'user-a')));
    await assertFails(getDoc(doc(adminDb, 'telegramSecrets', 'user-a')));
    await assertFails(getDoc(doc(anonDb, 'telegramSecrets', 'user-a')));
    await assertFails(setDoc(doc(userADb, 'telegramSecrets', 'user-b'), { botToken: 'injected' }));
    await assertFails(setDoc(doc(userADb, 'telegramSecrets', 'user-a'), { botToken: 'overwrite' }));
    await assertFails(deleteDoc(doc(userADb, 'telegramSecrets', 'user-a')));
    await assertFails(updateDoc(doc(userBDb, 'telegramSecrets', 'user-a'), { botToken: 'stolen' }));
    console.log('PASS rules: telegramSecrets is server-only (all client reads/writes denied)');

    const manySettings: Record<string, any> = { theme: 'dark' };
    for (let i = 0; i < 41; i += 1) manySettings[`f${i}`] = i;
    await assertFails(setDoc(doc(userADb, 'users', 'user-a', 'settings', 'too-big'), manySettings));
    console.log('PASS rules: owner can access own settings/telegramConfig; field size and key count limits enforced');

    // --- Usage is server-only ---
    await assertFails(setDoc(doc(userADb, 'users', 'user-a', 'usage', '2026-12-18'), {
      userId: 'user-a',
      adCount: 999,
    }));
    await assertSucceeds(setDoc(doc(userADb, 'users', 'user-a', 'adDrafts', 'draft-new'), {
      userId: 'user-a',
      content: 'Draft',
    }));
    await assertFails(setDoc(doc(userADb, 'users', 'user-a', 'adDrafts', 'draft-bad'), {
      userId: 'user-b',
      content: 'Draft',
    }));
    console.log('PASS rules: usage counters are server-only; owner draft rules enforced');

    // --- User creation cannot self-assign paid plans ---
    const newOwnerDb = testEnv.authenticatedContext('new-owner').firestore();
    await assertSucceeds(setDoc(doc(newOwnerDb, 'users', 'new-owner'), {
      uid: 'new-owner',
      currentPlan: 'free',
      subscriptionStatus: 'active',
    }));
    await assertFails(setDoc(doc(userADb, 'users', 'fake-pro'), {
      uid: 'fake-pro',
      currentPlan: 'pro',
      subscriptionStatus: 'active',
    }));
    await assertFails(setDoc(doc(userADb, 'users', 'fake-expiry'), {
      uid: 'fake-expiry',
      currentPlan: 'free',
      planExpiresAt: futureIso,
    }));
    await assertFails(setDoc(doc(userADb, 'users', 'fake-status'), {
      uid: 'fake-status',
      currentPlan: 'free',
      subscriptionStatus: 'bogus',
    }));
    console.log('PASS rules: new users cannot self-assign paid plans, expiry or invalid status');

    // --- Admin claim ---
    await assertSucceeds(updateDoc(doc(adminDb, 'users', 'admin-1'), {
      currentPlan: 'ultra',
      subscriptionStatus: 'active',
      planExpiresAt: futureIso,
    }));
    await assertFails(updateDoc(doc(adminDb, 'users', 'user-a'), { currentPlan: 'ultra' }));
    await assertFails(getDoc(doc(adminDb, 'users', 'user-a')));
    console.log('PASS rules: admin claim manages own subscription only; rules do not grant cross-user client access');

    await assertFails(setDoc(doc(emailAdminDb, 'users', 'email-admin-1'), {
      uid: 'email-admin-1',
      currentPlan: 'ultra',
      subscriptionStatus: 'active',
    }));
    await assertFails(updateDoc(doc(emailAdminDb, 'users', 'email-admin-1'), { currentPlan: 'ultra' }));
    await assertFails(updateDoc(doc(emailAdminDb, 'users', 'user-a'), { currentPlan: 'ultra' }));
    console.log('PASS rules: admin email without the admin claim cannot escalate or change plans');

    // --- telegramLinkCodes ---
    await assertSucceeds(getDoc(doc(userADb, 'telegramLinkCodes', 'CODEAAAA')));
    await assertFails(getDoc(doc(userBDb, 'telegramLinkCodes', 'CODEAAAA')));
    await assertFails(updateDoc(doc(userADb, 'telegramLinkCodes', 'CODEAAAA'), { status: 'linked' }));
    await assertFails(deleteDoc(doc(userADb, 'telegramLinkCodes', 'CODEAAAA')));
    await assertFails(getDocs(collection(userADb, 'telegramLinkCodes')));

    await assertSucceeds(setDoc(doc(userADb, 'telegramLinkCodes', 'CODEBBBB'), {
      userId: 'user-a',
      status: 'pending',
      createdAt: Timestamp.now(),
      expiresAt: validCodeExpiry,
    }));
    await assertFails(setDoc(doc(userBDb, 'telegramLinkCodes', 'CODECCCC'), {
      userId: 'user-a',
      status: 'pending',
      createdAt: Timestamp.now(),
      expiresAt: validCodeExpiry,
    }));
    await assertFails(setDoc(doc(userBDb, 'telegramLinkCodes', 'CODEDDDD'), {
      userId: 'user-b',
      status: 'linked',
      createdAt: Timestamp.now(),
      expiresAt: validCodeExpiry,
    }));
    await assertFails(setDoc(doc(userBDb, 'telegramLinkCodes', 'CODEEEEE'), {
      userId: 'user-b',
      status: 'pending',
      createdAt: Timestamp.now(),
      expiresAt: expiredCodeExpiry,
    }));
    await assertFails(setDoc(doc(userBDb, 'telegramLinkCodes', 'CODEEFFF'), {
      userId: 'user-b',
      status: 'pending',
      createdAt: Timestamp.now(),
      expiresAt: tooFarCodeExpiry,
    }));
    await assertFails(setDoc(doc(userBDb, 'telegramLinkCodes', 'CODEGGGG'), {
      userId: 'user-b',
      status: 'pending',
      createdAt: Timestamp.now(),
      expiresAt: validCodeExpiry,
      extra: true,
    }));
    await assertFails(setDoc(doc(userBDb, 'telegramLinkCodes', 'lowercas'), {
      userId: 'user-b',
      status: 'pending',
      createdAt: Timestamp.now(),
      expiresAt: validCodeExpiry,
    }));
    console.log('PASS rules: telegramLinkCodes is owner-only, 8 uppercase chars, pending only, max 15 min expiry, no client update/delete/list');

    // --- telegramChats ---
    await assertSucceeds(getDoc(doc(userADb, 'telegramChats', 'chat-a')));
    await assertFails(getDoc(doc(userBDb, 'telegramChats', 'chat-a')));
    await assertFails(setDoc(doc(userBDb, 'telegramChats', 'chat-b'), { userId: 'user-b' }));
    await assertFails(updateDoc(doc(userADb, 'telegramChats', 'chat-a'), { userId: 'user-b' }));
    await assertFails(deleteDoc(doc(userADb, 'telegramChats', 'chat-a')));
    console.log('PASS rules: telegramChats is owner-read only; client writes denied');

    // --- Top-level orders ---
    await assertSucceeds(getDoc(doc(userADb, 'orders', 'order-a')));
    await assertFails(getDoc(doc(userBDb, 'orders', 'order-a')));
    await assertFails(getDocs(collection(userADb, 'orders')));
    await assertFails(getDocs(collection(userBDb, 'orders')));
    console.log('PASS rules: top-level orders are owner-get only, list denied');
  } finally {
    await testEnv.cleanup();
  }
}

void run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
