/**
 * Phase 2 security audit: Click callback validation, idempotency and atomicity.
 * Uses an in-memory fake Firestore only. No production data or real payment.
 */

import assert from 'node:assert/strict';
import { FakeFirestore } from './helpers/fakeFirestore';
import { adminDb } from '../server/src/firebaseAdmin';
import {
  CLICK_ERRORS,
  generatePrepareSignature,
  generateCompleteSignature,
  handleClickPrepare,
  handleClickComplete,
  handleClickCancel,
  PLAN_PRICES,
  type ClickPrepareRequestBody,
  type ClickCompleteRequestBody,
} from '../server/src/clickService';

const SERVICE_ID = 'svc-test-1';
const SECRET_KEY = 'click_test_secret_key_do_not_use_in_prod';
const AMOUNT = String(PLAN_PRICES.pro.amount);
const SIGN_TIME = '2026-12-18 10:00:00';

process.env.CLICK_SERVICE_ID = SERVICE_ID;
process.env.CLICK_SECRET_KEY = SECRET_KEY;

function prepareBody(overrides: Partial<ClickPrepareRequestBody> = {}): ClickPrepareRequestBody {
  const base: ClickPrepareRequestBody = {
    click_trans_id: 'click-tx-1',
    service_id: SERVICE_ID,
    click_paydoc_id: 'paydoc-1',
    merchant_trans_id: 'ord_click_1',
    amount: AMOUNT,
    action: '0',
    sign_time: SIGN_TIME,
    ...overrides,
  };
  base.sign_string = generatePrepareSignature(
    base.click_trans_id as any,
    base.service_id as any,
    SECRET_KEY,
    String(base.merchant_trans_id || ''),
    base.amount as any,
    '0',
    String(base.sign_time || '')
  );
  return base;
}

function completeBody(overrides: Partial<ClickCompleteRequestBody> = {}): ClickCompleteRequestBody {
  const base: ClickCompleteRequestBody = {
    click_trans_id: 'click-tx-1',
    service_id: SERVICE_ID,
    click_paydoc_id: 'paydoc-1',
    merchant_trans_id: 'ord_click_1',
    merchant_prepare_id: 'ord_click_1',
    amount: AMOUNT,
    action: '1',
    sign_time: SIGN_TIME,
    error: '0',
    ...overrides,
  };
  base.sign_string = generateCompleteSignature(
    base.click_trans_id as any,
    base.service_id as any,
    SECRET_KEY,
    String(base.merchant_trans_id || ''),
    String(base.merchant_prepare_id || ''),
    base.amount as any,
    '1',
    String(base.sign_time || '')
  );
  return base;
}

function cancelBody(overrides: Partial<ClickCompleteRequestBody> = {}): ClickCompleteRequestBody {
  const base: ClickCompleteRequestBody = {
    click_trans_id: 'click-tx-1',
    service_id: SERVICE_ID,
    click_paydoc_id: 'paydoc-1',
    merchant_trans_id: 'ord_click_1',
    merchant_prepare_id: 'ord_click_1',
    amount: AMOUNT,
    action: '2',
    sign_time: SIGN_TIME,
    ...overrides,
  };
  base.sign_string = generateCompleteSignature(
    base.click_trans_id as any,
    base.service_id as any,
    SECRET_KEY,
    String(base.merchant_trans_id || ''),
    String(base.merchant_prepare_id || ''),
    base.amount as any,
    '2',
    String(base.sign_time || '')
  );
  return base;
}

function pendingOrder(id = 'ord_click_1', userId = 'user-a'): Record<string, any> {
  const now = new Date().toISOString();
  return {
    id,
    userId,
    userEmail: 'user-a@example.test',
    plan: 'pro',
    amount: PLAN_PRICES.pro.amount,
    currency: 'UZS',
    status: 'pending',
    provider: 'click',
    createdAt: now,
    updatedAt: now,
  };
}

async function main() {
  const fake = new FakeFirestore();
  fake.installOn(adminDb as any);

  // 1. Invalid signature is rejected before any Firestore write.
  fake.seed('orders/ord_click_1', pendingOrder());
  const badSign = prepareBody();
  badSign.sign_string = '0'.repeat(32);
  const badSignRes = await handleClickPrepare(badSign);
  assert.equal(badSignRes.error, CLICK_ERRORS.SIGN_CHECK_FAILED);
  assert.equal(fake.read('orders/ord_click_1')?.status, 'pending');
  console.log('PASS click: invalid prepare signature rejected without state change');

  // 2. Wrong service_id is rejected even with a valid signature.
  const wrongService = prepareBody({ service_id: 'other-service' });
  const wrongServiceRes = await handleClickPrepare(wrongService);
  assert.equal(wrongServiceRes.error, CLICK_ERRORS.SIGN_CHECK_FAILED);
  assert.equal(fake.read('orders/ord_click_1')?.status, 'pending');
  console.log('PASS click: service_id mismatch rejected');

  // 3. Wrong action code is rejected.
  const wrongAction = prepareBody();
  wrongAction.action = '1';
  wrongAction.sign_string = generatePrepareSignature(
    wrongAction.click_trans_id as any,
    wrongAction.service_id as any,
    SECRET_KEY,
    String(wrongAction.merchant_trans_id),
    wrongAction.amount as any,
    '1',
    SIGN_TIME
  );
  assert.equal((await handleClickPrepare(wrongAction)).error, CLICK_ERRORS.ACTION_NOT_FOUND);
  console.log('PASS click: wrong action code rejected');

  // 4. Unknown merchant_trans_id returns USER_NOT_FOUND.
  const unknownOrder = prepareBody({ merchant_trans_id: 'ord_missing' });
  assert.equal((await handleClickPrepare(unknownOrder)).error, CLICK_ERRORS.USER_NOT_FOUND);
  console.log('PASS click: unknown merchant_trans_id rejected');

  // 5. Amount mismatch is rejected.
  const badAmount = prepareBody({ amount: '1000' });
  assert.equal((await handleClickPrepare(badAmount)).error, CLICK_ERRORS.INCORRECT_AMOUNT);
  assert.equal(fake.read('orders/ord_click_1')?.status, 'pending');
  console.log('PASS click: prepare amount mismatch rejected');

  // 6. Valid prepare moves pending -> prepared.
  const prepared = await handleClickPrepare(prepareBody());
  assert.equal(prepared.error, CLICK_ERRORS.SUCCESS);
  assert.equal(prepared.merchant_prepare_id, 'ord_click_1');
  assert.equal(fake.read('orders/ord_click_1')?.status, 'prepared');
  assert.equal(fake.read('orders/ord_click_1')?.clickTransId, 'click-tx-1');
  console.log('PASS click: valid prepare updates order once');

  // 7. Duplicate prepare with same click_trans_id is idempotent.
  const duplicatePrepare = await handleClickPrepare(prepareBody());
  assert.equal(duplicatePrepare.error, CLICK_ERRORS.SUCCESS);
  assert.equal(fake.read('orders/ord_click_1')?.status, 'prepared');
  console.log('PASS click: duplicate prepare with same transaction is idempotent');

  // 8. Prepare with a different click_trans_id on a prepared order fails.
  const otherPrepare = prepareBody({ click_trans_id: 'click-tx-2' });
  assert.equal((await handleClickPrepare(otherPrepare)).error, CLICK_ERRORS.REQUEST_ERROR);
  assert.equal(fake.read('orders/ord_click_1')?.clickTransId, 'click-tx-1');
  console.log('PASS click: second transaction cannot prepare the same order');

  // 9. Complete validation: signature, amount, prepare id, transaction id.
  const badCompleteSign = completeBody();
  badCompleteSign.sign_string = 'f'.repeat(32);
  assert.equal((await handleClickComplete(badCompleteSign)).error, CLICK_ERRORS.SIGN_CHECK_FAILED);

  assert.equal((await handleClickComplete(completeBody({ amount: '1' }))).error, CLICK_ERRORS.INCORRECT_AMOUNT);

  const wrongPrepareId = completeBody({ merchant_prepare_id: 'other-order' });
  assert.equal((await handleClickComplete(wrongPrepareId)).error, CLICK_ERRORS.REQUEST_ERROR);

  const wrongClickTrans = completeBody({ click_trans_id: 'click-tx-999' });
  assert.equal((await handleClickComplete(wrongClickTrans)).error, CLICK_ERRORS.REQUEST_ERROR);

  assert.equal(fake.read('orders/ord_click_1')?.status, 'prepared');
  assert.equal(fake.read('users/user-a'), undefined);
  console.log('PASS click: complete rejects bad signature, amount, prepare id and transaction id');

  // 10. Complete provisions the plan once and sets a 30-day expiry.
  const beforeComplete = Date.now();
  const completed = await handleClickComplete(completeBody());
  assert.equal(completed.error, CLICK_ERRORS.SUCCESS);
  const orderAfterComplete = fake.read('orders/ord_click_1')!;
  assert.equal(orderAfterComplete.status, 'paid');
  assert.equal(orderAfterComplete.clickTransId, 'click-tx-1');
  const userAfterComplete = fake.read('users/user-a')!;
  assert.equal(userAfterComplete.currentPlan, 'pro');
  assert.equal(userAfterComplete.subscriptionStatus, 'active');
  const firstExpiryMs = new Date(userAfterComplete.planExpiresAt).getTime();
  assert.ok(firstExpiryMs >= beforeComplete + 30 * 24 * 60 * 60 * 1000 - 5000);
  assert.ok(firstExpiryMs <= Date.now() + 30 * 24 * 60 * 60 * 1000 + 5000);
  console.log('PASS click: complete atomically marks order paid and provisions Pro plan');

  // 11. Replay with the same click_trans_id is idempotent (no second extension).
  const replay = await handleClickComplete(completeBody());
  assert.equal(replay.error, CLICK_ERRORS.SUCCESS);
  assert.equal(fake.read('users/user-a')?.planExpiresAt, userAfterComplete.planExpiresAt);
  console.log('PASS click: same-transaction complete replay does not extend plan again');

  // 12. A different click_trans_id cannot re-provision a paid order.
  const replayOther = completeBody({ click_trans_id: 'click-tx-2' });
  assert.equal((await handleClickComplete(replayOther)).error, CLICK_ERRORS.ALREADY_PAID);
  assert.equal(fake.read('users/user-a')?.planExpiresAt, userAfterComplete.planExpiresAt);
  console.log('PASS click: different-transaction replay on paid order is blocked');

  // 13. Cancel after paid is blocked for both action=2 and error<0 complete.
  const cancelPaid = await handleClickCancel(cancelBody());
  assert.notEqual(cancelPaid.error, CLICK_ERRORS.SUCCESS);
  const cancelViaComplete = await handleClickComplete(completeBody({ error: '-5', error_note: 'cancelled' }));
  assert.equal(cancelViaComplete.error, CLICK_ERRORS.ALREADY_PAID);
  assert.equal(fake.read('orders/ord_click_1')?.status, 'paid');
  console.log('PASS click: paid order cannot be cancelled or downgraded');

  // 14. Cancel pending order works, then complete is rejected.
  fake.seed('orders/ord_click_cancel', pendingOrder('ord_click_cancel', 'user-b'));
  const cancelBody1 = cancelBody({ merchant_trans_id: 'ord_click_cancel', merchant_prepare_id: 'ord_click_cancel' });
  const cancelled = await handleClickCancel(cancelBody1);
  assert.equal(cancelled.error, CLICK_ERRORS.SUCCESS);
  assert.equal(fake.read('orders/ord_click_cancel')?.status, 'cancelled');
  const completeCancelled = completeBody({
    merchant_trans_id: 'ord_click_cancel',
    merchant_prepare_id: 'ord_click_cancel',
  });
  assert.equal((await handleClickComplete(completeCancelled)).error, CLICK_ERRORS.TRANSACTION_CANCELLED);
  assert.equal(fake.read('orders/ord_click_cancel')?.status, 'cancelled');
  console.log('PASS click: cancelled order stays cancelled');

  // 15. Non-Click manual orders cannot be driven by Click callbacks.
  fake.seed('orders/ord_manual', {
    ...pendingOrder('ord_manual', 'user-c'),
    provider: 'manual_card',
    status: 'awaiting_receipt',
  });
  assert.equal(
    (await handleClickPrepare(prepareBody({ merchant_trans_id: 'ord_manual' }))).error,
    CLICK_ERRORS.USER_NOT_FOUND
  );
  assert.equal(
    (await handleClickComplete(
      completeBody({ merchant_trans_id: 'ord_manual', merchant_prepare_id: 'ord_manual' })
    )).error,
    CLICK_ERRORS.USER_NOT_FOUND
  );
  assert.equal(
    (await handleClickCancel(
      cancelBody({ merchant_trans_id: 'ord_manual', merchant_prepare_id: 'ord_manual' })
    )).error,
    CLICK_ERRORS.USER_NOT_FOUND
  );
  assert.equal(fake.read('orders/ord_manual')?.status, 'awaiting_receipt');
  console.log('PASS click: manual orders are isolated from Click callbacks');

  // 16. Parallel prepare: exactly one transaction wins.
  fake.seed('orders/ord_parallel_prepare', pendingOrder('ord_parallel_prepare', 'user-p'));
  const prepareAttempts = Array.from({ length: 5 }, (_, index) =>
    handleClickPrepare(
      prepareBody({
        merchant_trans_id: 'ord_parallel_prepare',
        click_trans_id: `parallel-prepare-${index}`,
      })
    )
  );
  const prepareResults = await Promise.all(prepareAttempts);
  const prepareSuccesses = prepareResults.filter((r) => r.error === CLICK_ERRORS.SUCCESS);
  assert.equal(prepareSuccesses.length, 1, 'only one parallel prepare must succeed');
  assert.equal(fake.read('orders/ord_parallel_prepare')?.status, 'prepared');
  console.log('PASS click: parallel prepare has exactly one winner');

  // 17. Parallel complete: every retry is idempotent and plan is extended exactly once.
  fake.seed('orders/ord_parallel_complete', pendingOrder('ord_parallel_complete', 'user-q'));
  const parallelCompleteBody = completeBody({
    merchant_trans_id: 'ord_parallel_complete',
    merchant_prepare_id: 'ord_parallel_complete',
    click_trans_id: 'parallel-complete-1',
  });
  const beforeParallelComplete = Date.now();
  const completeResults = await Promise.all(
    Array.from({ length: 5 }, () => handleClickComplete({ ...parallelCompleteBody }))
  );
  assert.ok(completeResults.every((r) => r.error === CLICK_ERRORS.SUCCESS));
  const parallelOrder = fake.read('orders/ord_parallel_complete')!;
  assert.equal(parallelOrder.status, 'paid');
  const parallelUser = fake.read('users/user-q')!;
  const parallelExpiryMs = new Date(parallelUser.planExpiresAt).getTime();
  assert.ok(parallelExpiryMs >= beforeParallelComplete + 30 * 24 * 60 * 60 * 1000 - 5000);
  assert.ok(parallelExpiryMs <= Date.now() + 30 * 24 * 60 * 60 * 1000 + 5000);
  console.log('PASS click: parallel complete is atomic and provisions once');

  // 18. Parallel mixed complete/cancel cannot cancel a paid order.
  fake.seed('orders/ord_parallel_mixed', pendingOrder('ord_parallel_mixed', 'user-r'));
  const mixedComplete = completeBody({
    merchant_trans_id: 'ord_parallel_mixed',
    merchant_prepare_id: 'ord_parallel_mixed',
    click_trans_id: 'mixed-tx-1',
  });
  const mixedCancel = cancelBody({
    merchant_trans_id: 'ord_parallel_mixed',
    merchant_prepare_id: 'ord_parallel_mixed',
    click_trans_id: 'mixed-tx-1',
  });
  await Promise.all([handleClickComplete({ ...mixedComplete }), handleClickCancel({ ...mixedCancel })]);
  const mixedOrder = fake.read('orders/ord_parallel_mixed')!;
  if (mixedOrder.status === 'paid') {
    assert.equal(fake.read('users/user-r')?.currentPlan, 'pro');
  } else {
    assert.equal(mixedOrder.status, 'cancelled');
    assert.equal(fake.read('users/user-r'), undefined);
  }
  console.log(`PASS click: parallel complete/cancel ends in a consistent state (${mixedOrder.status})`);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
