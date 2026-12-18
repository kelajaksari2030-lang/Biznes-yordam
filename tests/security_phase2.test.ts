import assert from 'node:assert/strict';
import { escapeReceiptHtml } from '../src/services/barcodePrinterService';
import { calculateMd5, signaturesMatch } from '../server/src/clickService';
import { createRateLimiter, resetRateLimitBuckets } from '../server/src/rateLimit';

async function main() {
  // Receipt HTML escaping blocks script and attribute injection.
  assert.equal(
    escapeReceiptHtml('<img src=x onerror="alert(1)">'),
    '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'
  );
  assert.equal(escapeReceiptHtml("O'zbek & Co"), 'O&#39;zbek &amp; Co');
  console.log('PASS receipt HTML escaping');

  // Constant-time signature helper accepts only valid 32-hex matches.
  const good = calculateMd5('sample-click-signature');
  assert.equal(signaturesMatch(good, good.toUpperCase()), true);
  assert.equal(signaturesMatch(good, '0'.repeat(32)), false);
  assert.equal(signaturesMatch(good, 'bad'), false);
  assert.equal(signaturesMatch(good, ''), false);
  console.log('PASS click signature comparison');

  // Rate limiter stops requests above the limit and sends Retry-After.
  resetRateLimitBuckets();
  const limiter = createRateLimiter({ windowMs: 60_000, max: 2, keyPrefix: 'test' });
  let nextCalls = 0;
  let statusCode = 0;
  const headers: Record<string, string> = {};
  let body: any = null;
  const res: any = {
    setHeader: (key: string, value: string) => {
      headers[key.toLowerCase()] = value;
    },
    status: (code: number) => {
      statusCode = code;
      return {
        json: (payload: any) => {
          body = payload;
        },
      };
    },
  };
  const req: any = { ip: '127.0.0.1', user: { uid: 'u1' } };
  const next = () => {
    nextCalls += 1;
  };

  limiter(req, res, next);
  limiter(req, res, next);
  limiter(req, res, next);
  assert.equal(nextCalls, 2);
  assert.equal(statusCode, 429);
  assert.equal(body?.error, 'rate_limited');
  assert.ok(Number(headers['retry-after']) >= 1);
  console.log('PASS rate limiter enforcement');
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
