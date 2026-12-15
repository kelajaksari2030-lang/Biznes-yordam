/**
 * One-time admin custom claim check/setup tool.
 *
 * Usage (on a machine that has the Firebase service account JSON file):
 *   node scripts/admin-claim.mjs <path-to-service-account.json> [email]
 *
 * Or with the JSON in an environment variable:
 *   FIREBASE_SERVICE_ACCOUNT_KEY='...' node scripts/admin-claim.mjs
 *
 * The email defaults to kelajaksari2030@gmail.com.
 * If the account has no admin: true claim, the script adds it and preserves
 * other existing claims. No secret values are printed.
 */
import fs from 'node:fs';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const PROJECT_ID = 'gen-lang-client-0498548617';
const DEFAULT_EMAIL = 'kelajaksari2030@gmail.com';

const filePath = process.argv[2];
const email = process.argv[3] || DEFAULT_EMAIL;

let raw = '';
if (filePath) {
  raw = fs.readFileSync(filePath, 'utf8');
} else if (process.env.FIREBASE_SERVICE_ACCOUNT_KEY) {
  raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
} else {
  console.error('Service account JSON file path or FIREBASE_SERVICE_ACCOUNT_KEY is required.');
  process.exit(1);
}

let serviceAccount;
try {
  serviceAccount = JSON.parse(raw);
} catch {
  serviceAccount = JSON.parse(raw.trim().replace(/\\n/g, '\n'));
}
serviceAccount.project_id = serviceAccount.project_id || PROJECT_ID;

if (!getApps().length) {
  initializeApp({ credential: cert(serviceAccount), projectId: PROJECT_ID });
}

const auth = getAuth();
const user = await auth.getUserByEmail(email);
const claims = user.customClaims || {};
const before = claims.admin === true;

if (before) {
  console.log(JSON.stringify({ email: user.email, uid: user.uid, adminClaimBefore: true, updated: false }));
  process.exit(0);
}

await auth.setCustomUserClaims(user.uid, { ...claims, admin: true });
const updated = await auth.getUser(user.uid);
const after = (updated.customClaims || {}).admin === true;

console.log(JSON.stringify({ email: user.email, uid: user.uid, adminClaimBefore: false, updated: after, adminClaimAfter: after }));
