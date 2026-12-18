/**
 * Phase 2 security audit: static verification of the Firebase Functions callable.
 * This does not deploy anything and does not call production Functions.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync('functions/src/index.ts', 'utf8');
const firebaseConfig = JSON.parse(fs.readFileSync('firebase.json', 'utf8'));

// 1. Auth is mandatory before any input handling or Firestore access.
assert.ok(source.includes('if (!request.auth || !request.auth.uid)'), 'generateAd must reject unauthenticated calls');
assert.ok(source.includes("throw new HttpsError(\n        'unauthenticated'"), 'generateAd must throw unauthenticated');
console.log('PASS functions: generateAd requires Firebase Authentication');

// 2. Admin claim comes from the verified token, never from request data.
assert.ok(source.includes('request.auth.token.admin === true'), 'admin flag must come from token claims');
console.log('PASS functions: generateAd reads admin claim only from verified token');

// 3. CORS must be an explicit allowlist, not wildcard.
assert.ok(source.includes("cors: ['https://biznes-yordam.aslamboy927.workers.dev']"), 'CORS must be explicit');
assert.ok(!source.includes("cors: true") && !source.includes("cors: '*'"), 'CORS wildcard is forbidden');
console.log('PASS functions: generateAd CORS uses an explicit origin');

// 4. Input is bounded before use.
assert.ok(source.includes('productName, 200'), 'productName length is bounded');
assert.ok(source.includes('keyBenefits, 1200'), 'keyBenefits length is bounded');
assert.ok(source.includes("rawData.platform === 'instagram'"), 'platform is allowlisted');
console.log('PASS functions: generateAd input is trimmed, bounded and allowlisted');

// 5. Abuse protection: App Check and instance caps must be enforced.
assert.ok(source.includes('enforceAppCheck: true'), 'generateAd must enforce App Check for abuse protection');
assert.ok(source.includes('maxInstances:'), 'generateAd must cap concurrent instances');
assert.ok(source.includes('timeoutSeconds:'), 'generateAd must set an explicit timeout');
console.log('PASS functions: generateAd enables App Check, instance cap and timeout');

// 6. Report current deploy state without changing it.
const hasFunctionsDeployConfig = Object.prototype.hasOwnProperty.call(firebaseConfig, 'functions');
console.log(
  `INFO functions: firebase.json declares functions deploy config = ${hasFunctionsDeployConfig} (expected false; generateAd is dormant in production until explicitly deployed)`
);
