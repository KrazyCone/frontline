// Publishes firestore.rules with the Admin SDK. This uses the existing FIREBASE_SERVICE_ACCOUNT
// secret and avoids the Firebase CLI's extra Google Cloud API permission check.
import { readFileSync } from 'node:fs';
import { cert, initializeApp } from 'firebase-admin/app';
import { getSecurityRules } from 'firebase-admin/security-rules';

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT is not set');
const app = initializeApp({ credential: cert(JSON.parse(raw)) });
const rules = getSecurityRules(app);
const ruleset = await rules.releaseFirestoreRulesetFromSource(readFileSync(new URL('../firestore.rules', import.meta.url)));
console.log(`Firestore rules released: ${ruleset.name ?? '(new ruleset)'}`);
