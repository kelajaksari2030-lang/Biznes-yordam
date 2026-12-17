/**
 * BiznesYordam - Frontend <-> Backend API Integration Tests
 *
 * Verifies:
 *   1. Backend URL normalization and missing-URL error
 *   2. Successful request to configured backend URL
 *   3. 4xx/5xx error mapping
 *   4. Timeout handling (including retry after 401)
 *   5. Network retry behavior
 *   6. All AI module endpoints and payload routing
 *   7. Local Firebase/offline fallback functions remain available
 */

import assert from 'node:assert/strict';
import { auth } from '../src/services/firebase';
import {
  BACKEND_URL_NOT_CONFIGURED_MESSAGE,
  normalizeBackendBaseUrl,
  resolveBackendBaseUrl,
} from '../src/services/backendConfig';
import {
  requestAdGenerationFromBackend,
  requestAiFromBackend,
} from '../src/services/adBackendService';
import { requestAdLabFromBackend, runAdLabExperiment } from '../src/services/adLabService';
import { requestCustomerRepliesFromBackend } from '../src/services/customerRepliesService';
import {
  requestBusinessDiagnosticsFromBackend,
  runBusinessDiagnostics,
} from '../src/services/businessDiagnosticsService';
import {
  requestTodayPlanFromBackend,
  generateTodayPlan,
} from '../src/services/todayNavigatorService';

const originalFetch = globalThis.fetch;
let tokenCalls = 0;

function setSignedInUser() {
  tokenCalls = 0;
  (auth as any).currentUser = {
    uid: 'test-user-1',
    getIdToken: async () => {
      tokenCalls += 1;
      return `token-${tokenCalls}`;
    },
  };
}

function setWindowHostname(hostname: string | null) {
  if (hostname === null) {
    delete (globalThis as any).window;
  } else {
    (globalThis as any).window = { location: { hostname } };
  }
}

function jsonResponse(status: number, body: any): any {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

async function main() {
  setSignedInUser();

  // 1. URL normalization
  assert.equal(normalizeBackendBaseUrl(''), '');
  assert.equal(normalizeBackendBaseUrl('undefined'), '');
  assert.equal(normalizeBackendBaseUrl('https://your-biznesyordam-backend.onrender.com'), '');
  assert.equal(normalizeBackendBaseUrl('https://example.com'), '');
  assert.equal(normalizeBackendBaseUrl('not a url'), '');
  assert.equal(normalizeBackendBaseUrl('ftp://backend.test'), '');
  assert.equal(normalizeBackendBaseUrl('https://biznes-yordam.onrender.com/'), 'https://biznes-yordam.onrender.com');
  assert.equal(normalizeBackendBaseUrl('  https://backend.test/api/  '), 'https://backend.test');

  setWindowHostname('localhost');
  assert.equal(resolveBackendBaseUrl(''), 'http://localhost:10000');
  assert.equal(resolveBackendBaseUrl('https://biznes-yordam.onrender.com'), 'https://biznes-yordam.onrender.com');

  // 2. Missing backend URL on production -> clear error, no fetch
  setWindowHostname('biznes-yordam.aslamboy927.workers.dev');
  let fetchCalls = 0;
  (globalThis as any).fetch = async () => {
    fetchCalls += 1;
    return jsonResponse(200, { success: true });
  };
  const missing = await requestAiFromBackend('/api/ai/ad-lab', {});
  assert.equal(fetchCalls, 0, 'fetch must not run without a backend URL');
  assert.equal(missing.error?.code, 'service_unavailable');
  assert.equal(missing.error?.message, BACKEND_URL_NOT_CONFIGURED_MESSAGE);
  assert.match(missing.error!.message, /manzili sozlanmagan/i);
  console.log('PASS backend URL missing -> clear error');

  // 3. Configured URL -> correct endpoint, auth header, payload
  let lastCall: any = null;
  (globalThis as any).fetch = async (url: string, init: any) => {
    lastCall = { url, init };
    return jsonResponse(200, {
      success: true,
      source: 'gemini',
      model: 'test-model',
      data: { ok: true },
      adCount: 1,
      dailyLimit: 5,
      remaining: 4,
      plan: 'free',
      date: '2026-12-17',
    });
  };
  const ok = await requestAiFromBackend(
    '/api/ai/ad-lab',
    { productOrService: 'Kofe' },
    undefined,
    { baseUrl: 'https://backend.test', timeoutMs: 500 }
  );
  assert.equal(ok.error, undefined);
  assert.deepEqual((ok.data as any)?.data, { ok: true });
  assert.equal(lastCall.url, 'https://backend.test/api/ai/ad-lab');
  assert.equal(lastCall.init.method, 'POST');
  assert.equal(lastCall.init.headers.Authorization, 'Bearer token-1');
  assert.equal(lastCall.init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(lastCall.init.body), { productOrService: 'Kofe' });
  console.log('PASS configured backend URL request');

  // 4. HTTP error mapping
  const httpCases: Array<{ status: number; body: any; code: string }> = [
    { status: 400, body: { error: 'invalid_argument', message: 'Xato input' }, code: 'invalid_argument' },
    { status: 429, body: { error: 'quota_exceeded', message: 'Limit tugadi' }, code: 'quota_exceeded' },
    { status: 503, body: { error: 'gemini_not_configured', message: 'Kalit yoq' }, code: 'gemini_not_configured' },
    { status: 503, body: { error: 'gemini_upstream_error', message: 'Band' }, code: 'gemini_upstream_error' },
    { status: 504, body: { error: 'gemini_timeout', message: 'Vaqt tugadi' }, code: 'gemini_timeout' },
    { status: 502, body: { error: 'gemini_invalid_response', message: 'JSON xato' }, code: 'gemini_invalid_response' },
    { status: 500, body: { error: 'credentials_missing' }, code: 'service_unavailable' },
    { status: 500, body: { error: 'permission_denied' }, code: 'service_unavailable' },
    { status: 404, body: {}, code: 'service_unavailable' },
    { status: 403, body: {}, code: 'service_unavailable' },
    { status: 500, body: { error: 'internal' }, code: 'service_unavailable' },
  ];
  for (const c of httpCases) {
    (globalThis as any).fetch = async () => jsonResponse(c.status, c.body);
    const res = await requestAiFromBackend('/api/ai/ad-lab', {}, undefined, {
      baseUrl: 'https://backend.test',
      timeoutMs: 500,
    });
    assert.equal(res.error?.code, c.code, `status ${c.status} should map to ${c.code}`);
    assert.ok(res.error?.message);
  }
  console.log('PASS 4xx/5xx error mapping');

  // 5. Timeout (first attempt aborts, no retry)
  fetchCalls = 0;
  (globalThis as any).fetch = async (_url: string, init: any) => {
    fetchCalls += 1;
    return new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  };
  const timedOut = await requestAiFromBackend('/api/ai/ad-lab', {}, undefined, {
    baseUrl: 'https://backend.test',
    timeoutMs: 25,
    retryDelayMs: 1,
  });
  assert.equal(timedOut.error?.code, 'gemini_timeout');
  assert.equal(fetchCalls, 1);
  console.log('PASS timeout handling');

  // 6. Network failure retries once with a fresh timeout
  fetchCalls = 0;
  (globalThis as any).fetch = async () => {
    fetchCalls += 1;
    if (fetchCalls === 1) throw new TypeError('Failed to fetch');
    return jsonResponse(200, { success: true, data: { retried: true } });
  };
  const statuses: string[] = [];
  const retried = await requestAiFromBackend('/api/ai/ad-lab', {}, (s) => statuses.push(s), {
    baseUrl: 'https://backend.test',
    timeoutMs: 500,
    retryDelayMs: 1,
    statusDelayMs: 1000,
  });
  assert.equal(retried.error, undefined);
  assert.equal(fetchCalls, 2);
  assert.ok(statuses.some((s) => s.includes("qayta bog'lanilmoqda")));
  console.log('PASS network retry');

  // 7. 401 -> token refresh retry succeeds
  fetchCalls = 0;
  setSignedInUser();
  (globalThis as any).fetch = async (_url: string, init: any) => {
    fetchCalls += 1;
    if (fetchCalls === 1) return jsonResponse(401, { success: false, message: 'Eski token' });
    assert.equal(init.headers.Authorization, 'Bearer token-2');
    return jsonResponse(200, { success: true, data: { fresh: true } });
  };
  const refreshed = await requestAiFromBackend('/api/ai/ad-lab', {}, undefined, {
    baseUrl: 'https://backend.test',
    timeoutMs: 500,
  });
  assert.equal(refreshed.error, undefined);
  assert.equal(tokenCalls, 2);
  console.log('PASS 401 token refresh retry');

  // 8. Timeout on the 401 retry is also handled
  fetchCalls = 0;
  setSignedInUser();
  (globalThis as any).fetch = async (_url: string, init: any) => {
    fetchCalls += 1;
    if (fetchCalls === 1) return jsonResponse(401, { success: false });
    return new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  };
  const retryTimeout = await requestAiFromBackend('/api/ai/ad-lab', {}, undefined, {
    baseUrl: 'https://backend.test',
    timeoutMs: 25,
  });
  assert.equal(retryTimeout.error?.code, 'gemini_timeout');
  console.log('PASS timeout on 401 retry');

  // 9. All AI modules call the right backend paths
  setWindowHostname('localhost');
  setSignedInUser();
  const calledUrls: string[] = [];
  (globalThis as any).fetch = async (url: string) => {
    calledUrls.push(url);
    return jsonResponse(200, {
      success: true,
      source: 'gemini',
      model: 'test-model',
      adText: 'Reklama',
      headline: 'Sarlavha',
      hashtags: ['#test'],
      data: { ok: true },
      adCount: 1,
      dailyLimit: 5,
      remaining: 4,
      plan: 'free',
      date: '2026-12-17',
    });
  };

  const adLab = await requestAdLabFromBackend({ productOrService: 'Kofe' } as any);
  assert.equal(adLab.error, undefined);
  const replies = await requestCustomerRepliesFromBackend({ customerMessage: 'Narxi qancha?' } as any);
  assert.equal(replies.error, undefined);
  const diag = await requestBusinessDiagnosticsFromBackend({ productOrService: 'Kofe' } as any);
  assert.equal(diag.error, undefined);
  const today = await requestTodayPlanFromBackend({ businessType: 'Savdo' } as any);
  assert.equal(today.error, undefined);
  const ad = await requestAdGenerationFromBackend({ productName: 'Kofe' } as any);
  assert.equal(ad.error, undefined);
  assert.equal(ad.data?.adText, 'Reklama');

  assert.deepEqual(calledUrls, [
    'http://localhost:10000/api/ai/ad-lab',
    'http://localhost:10000/api/ai/customer-replies',
    'http://localhost:10000/api/ai/business-diagnostics',
    'http://localhost:10000/api/ai/today-navigator',
    'http://localhost:10000/api/generate-ad',
  ]);
  console.log('PASS all AI module endpoints');

  // 10. Existing local fallback functions remain available
  const fallbackAdLab = runAdLabExperiment({
    productOrService: 'Kofe',
    targetAudience: 'Ofis xodimlari',
    platform: 'instagram',
    objective: 'sales',
    budget: '100000',
    specialOfferOrStyle: '',
  } as any);
  assert.equal(fallbackAdLab.strategies.length, 3);

  const fallbackDiag = runBusinessDiagnostics({
    businessType: 'Savdo',
    productOrService: 'Kofe',
    targetAudience: 'Ofis xodimlari',
    monthlyRevenue: '',
    mainProblem: 'Sotuv past',
    currentGoal: 'Oshirish',
  } as any);
  assert.equal(fallbackDiag.sevenDayActionPlan.length, 7);

  const fallbackToday = generateTodayPlan({
    businessType: 'Savdo',
    mainProblem: 'Sotuv past',
    todayGoal: 'Oshirish',
    availableTime: '1h',
    budget: "0 so'm",
    clientStatus: '',
  } as any);
  assert.ok(fallbackToday.actionSteps.length >= 3);
  console.log('PASS local fallback functions');

  globalThis.fetch = originalFetch;
  setWindowHostname(null);
  console.log('\nAll backend API tests passed.');
}

main().catch((err) => {
  globalThis.fetch = originalFetch;
  setWindowHostname(null);
  console.error(err);
  process.exit(1);
});
