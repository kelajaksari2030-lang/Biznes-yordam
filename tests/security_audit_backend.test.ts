/**
 * Phase 2 security audit: backend authentication, admin authorization and IDOR.
 * Runs createApp against an in-memory fake Firestore and a stubbed token verifier.
 * No production Firebase calls, tokens or user data are used.
 */

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { FakeFirestore } from './helpers/fakeFirestore';
import { adminDb, adminAuth } from '../server/src/firebaseAdmin';
import { createApp } from '../server/src/index';

const fake = new FakeFirestore();
fake.installOn(adminDb as any);

process.env.NODE_ENV = 'production';
process.env.CORS_ORIGIN = 'https://biznes-yordam.aslamboy927.workers.dev';

let verifyCalls: Array<{ token: string; checkRevoked: boolean | undefined }> = [];

(adminAuth as any).verifyIdToken = async (token: string, checkRevoked?: boolean) => {
  verifyCalls.push({ token, checkRevoked });
  if (token === 'valid-user-a') {
    return { uid: 'user-a', email: 'a@example.test', admin: false };
  }
  if (token === 'valid-user-b') {
    return { uid: 'user-b', email: 'b@example.test', admin: false };
  }
  if (token === 'valid-admin') {
    return { uid: 'admin-1', email: 'admin@example.test', admin: true };
  }
  if (token === 'expired-token') {
    throw Object.assign(new Error('Firebase ID token has expired.'), { code: 'auth/id-token-expired' });
  }
  if (token === 'revoked-token') {
    throw Object.assign(new Error('Firebase ID token has been revoked.'), { code: 'auth/id-token-revoked' });
  }
  throw Object.assign(new Error('Invalid ID token'), { code: 'auth/argument-error' });
};

async function request(base: string, path: string, options: { method?: string; token?: string; body?: any } = {}) {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${base}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  let body: any = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

async function main() {
  // Seed data used by admin and IDOR tests.
  fake.seed('paymentConfig/manualCard', {
    cardNumber: '8600123456789012',
    cardOwner: 'Test Owner',
    adminTelegramChatId: '123456789',
  });
  fake.seed('telegramChats/chat-admin', { userId: 'admin-1', username: 'admin' });
  fake.seed('orders/click-order-a', {
    id: 'click-order-a',
    userId: 'user-a',
    plan: 'pro',
    amount: 79000,
    status: 'pending',
    provider: 'click',
  });
  fake.seed('orders/manual-order-a', {
    id: 'manual-order-a',
    code: 'ABCDEF',
    userId: 'user-a',
    userEmail: 'a@example.test',
    plan: 'pro',
    amount: 79000,
    currency: 'UZS',
    status: 'awaiting_receipt',
    provider: 'manual_card',
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
  });
  fake.seed('orders/manual-approve', {
    id: 'manual-approve',
    code: 'GHIJKL',
    userId: 'user-a',
    userEmail: 'a@example.test',
    plan: 'pro',
    amount: 79000,
    currency: 'UZS',
    status: 'pending_review',
    provider: 'manual_card',
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
  });
  fake.seed('orders/manual-reject', {
    id: 'manual-reject',
    code: 'MNOPQR',
    userId: 'user-a',
    userEmail: 'a@example.test',
    plan: 'pro',
    amount: 79000,
    currency: 'UZS',
    status: 'pending_review',
    provider: 'manual_card',
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
  });
  fake.seed('orders/manual-guard', {
    id: 'manual-guard',
    code: 'STUVWX',
    userId: 'user-a',
    userEmail: 'a@example.test',
    plan: 'pro',
    amount: 79000,
    currency: 'UZS',
    status: 'pending_review',
    provider: 'manual_card',
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
  });
  fake.seed('users/user-a', {
    uid: 'user-a',
    email: 'a@example.test',
    currentPlan: 'free',
    subscriptionStatus: 'inactive',
  });

  const server = createApp().listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // --- Token verification cases ---
    const noToken = await request(base, '/api/payment/manual/status/manual-order-a');
    assert.equal(noToken.status, 401);
    assert.equal(noToken.body?.error, 'unauthenticated');
    console.log('PASS auth: missing token returns 401');

    const badToken = await request(base, '/api/payment/manual/status/manual-order-a', { token: 'garbage' });
    assert.equal(badToken.status, 401);
    assert.equal(badToken.body?.error, 'unauthenticated');
    console.log('PASS auth: invalid token returns 401');

    const expired = await request(base, '/api/payment/manual/status/manual-order-a', { token: 'expired-token' });
    assert.equal(expired.status, 401);
    assert.equal(expired.body?.error, 'unauthenticated');
    assert.match(String(expired.body?.message || ''), /muddati o'tgan/i);
    console.log('PASS auth: expired token returns 401 with expiry message');

    const revoked = await request(base, '/api/payment/manual/status/manual-order-a', { token: 'revoked-token' });
    assert.equal(revoked.status, 401);
    console.log('PASS auth: revoked token returns 401');

    const userOk = await request(base, '/api/payment/manual/status/manual-order-a', { token: 'valid-user-a' });
    assert.equal(userOk.status, 200);
    assert.equal(userOk.body?.success, true);
    console.log('PASS auth: valid user token is accepted');

    // Hardening check: token verification must ask Firebase to check revocation.
    assert.ok(
      verifyCalls.some((call) => call.checkRevoked === true),
      'verifyIdToken must be called with checkRevoked=true so removed admin claims and disabled users stop immediately'
    );
    console.log('PASS auth: verifyIdToken enables revocation checks');

    // --- Admin endpoint matrix ---
    const adminEndpoints: Array<{ method: string; path: string; body?: any }> = [
      { method: 'GET', path: '/api/admin/payment/manual/config' },
      {
        method: 'POST',
        path: '/api/admin/payment/manual/config',
        body: { cardNumber: '8600123456789012', cardOwner: 'Test Owner', adminTelegramChatId: '123456789' },
      },
      { method: 'GET', path: '/api/admin/payment/manual/orders' },
      { method: 'POST', path: '/api/admin/payment/manual/orders/manual-approve/approve' },
      { method: 'POST', path: '/api/admin/payment/manual/orders/manual-reject/reject', body: { reason: 'not found' } },
    ];

    for (const endpoint of adminEndpoints) {
      const withoutToken = await request(base, endpoint.path, { method: endpoint.method, body: endpoint.body });
      assert.equal(withoutToken.status, 401, `${endpoint.method} ${endpoint.path} must reject missing token`);

      const invalid = await request(base, endpoint.path, {
        method: endpoint.method,
        token: 'garbage',
        body: endpoint.body,
      });
      assert.equal(invalid.status, 401, `${endpoint.method} ${endpoint.path} must reject invalid token`);

      const expiredAdmin = await request(base, endpoint.path, {
        method: endpoint.method,
        token: 'expired-token',
        body: endpoint.body,
      });
      assert.equal(expiredAdmin.status, 401, `${endpoint.method} ${endpoint.path} must reject expired token`);

      const regularUser = await request(base, endpoint.path, {
        method: endpoint.method,
        token: 'valid-user-a',
        body: endpoint.body,
      });
      assert.equal(regularUser.status, 403, `${endpoint.method} ${endpoint.path} must reject non-admin user`);
      assert.equal(regularUser.body?.error, 'forbidden');

      const admin = await request(base, endpoint.path, {
        method: endpoint.method,
        token: 'valid-admin',
        body: endpoint.body,
      });
      assert.equal(admin.status, 200, `${endpoint.method} ${endpoint.path} must allow admin`);
      assert.equal(admin.body?.success, true);
    }
    console.log('PASS admin: all 5 admin endpoints reject missing/invalid/expired/non-admin tokens and allow admin');

    // --- User A -> User B IDOR tests ---
    const userBManualStatus = await request(base, '/api/payment/manual/status/manual-order-a', {
      token: 'valid-user-b',
    });
    assert.equal(userBManualStatus.status, 404);
    assert.equal(userBManualStatus.body?.error, 'not_found');

    const userBReceipt = await request(base, '/api/payment/manual/receipt', {
      method: 'POST',
      token: 'valid-user-b',
      body: { orderId: 'manual-order-a', note: 'spoofed receipt' },
    });
    assert.equal(userBReceipt.status, 404);
    assert.equal(userBReceipt.body?.error, 'order_not_found');
    assert.equal(fake.read('orders/manual-order-a')?.status, 'awaiting_receipt');
    console.log('PASS IDOR: User B cannot read or submit receipt for User A manual order');

    const userBClickStatus = await request(base, '/api/payment/click/status/click-order-a', {
      token: 'valid-user-b',
    });
    assert.equal(userBClickStatus.status, 404);
    assert.equal(userBClickStatus.body?.error, 'not_found');

    const userAClickStatus = await request(base, '/api/payment/click/status/click-order-a', {
      token: 'valid-user-a',
    });
    assert.equal(userAClickStatus.status, 200);
    assert.equal(userAClickStatus.body?.status, 'pending');
    assert.equal(userAClickStatus.body?.plan, 'pro');
    console.log('PASS IDOR: Click order status is visible only to its owner');

    const userBAdminOrders = await request(base, '/api/admin/payment/manual/orders', {
      token: 'valid-user-b',
    });
    assert.equal(userBAdminOrders.status, 403);
    const userBApprove = await request(base, '/api/admin/payment/manual/orders/manual-guard/approve', {
      method: 'POST',
      token: 'valid-user-b',
    });
    assert.equal(userBApprove.status, 403);
    assert.equal(fake.read('orders/manual-guard')?.status, 'pending_review');
    assert.equal(fake.read('users/user-a')?.currentPlan, 'pro');
    console.log('PASS IDOR: regular user cannot list, approve or change any order');

    // Admin approval works only on a real manual order and updates the owner.
    assert.equal(fake.read('orders/manual-approve')?.status, 'paid');
    assert.equal(fake.read('users/user-a')?.currentPlan, 'pro');
    assert.equal(fake.read('orders/manual-reject')?.status, 'rejected');
    console.log('PASS admin: approve/reject mutations applied by admin');
  } finally {
    server.close();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
