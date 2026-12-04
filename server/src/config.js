import 'dotenv/config';
import { MIN_PASSCODE_LENGTH } from './security.js';
import { monthlyLimit } from './homevalue.js';
import { backupConfig } from './backup.js';

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}. See .env.example.`);
  return value;
}

export function loadConfig() {
  const plaidEnv = process.env.PLAID_ENV || 'sandbox';
  if (!['sandbox', 'production'].includes(plaidEnv)) {
    throw new Error(`PLAID_ENV must be "sandbox" or "production", got "${plaidEnv}"`);
  }
  const encryptionKey = Buffer.from(required('ENCRYPTION_KEY'), 'base64');
  if (encryptionKey.length !== 32) {
    throw new Error('ENCRYPTION_KEY must be 32 bytes, base64 encoded. Generate one with: npm run gen-key');
  }
  const appPasscode = required('APP_PASSCODE');
  if (appPasscode.length < MIN_PASSCODE_LENGTH) {
    throw new Error(`APP_PASSCODE must be at least ${MIN_PASSCODE_LENGTH} characters. A long random one is best: npm run gen-key makes one.`);
  }
  return {
    // Only this computer can reach the server unless HOST says otherwise.
    // tailscale serve forwards from the tailnet to 127.0.0.1, so this is enough.
    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.PORT || 8787),
    plaidClientId: required('PLAID_CLIENT_ID'),
    plaidSecret: required('PLAID_SECRET'),
    plaidEnv,
    plaidRedirectUri: process.env.PLAID_REDIRECT_URI || undefined,
    appPasscode,
    encryptionKey,
    databasePath: process.env.DATABASE_PATH || './data/budget.db',
    autoSyncHours: Number(process.env.AUTO_SYNC_HOURS || 6),
    corsOrigin: process.env.CORS_ORIGIN || '',
    // The address you open the app at, e.g. https://my-pc.tail1234.ts.net.
    // Optional: pins Face ID to that address instead of trusting the browser's Origin header.
    appOrigin: (process.env.APP_ORIGIN || '').replace(/\/+$/, ''),
    // "Today", month boundaries and the Sunday digest use this time zone.
    timezone: process.env.TIMEZONE || 'America/Denver',
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '',
    vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || '',
    // "Ask your budget" is off unless this is set.
    anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
    anthropicModel: process.env.ANTHROPIC_MODEL || '',
    // Home value estimates (free plan: 50 requests a month). Off unless set.
    rentcastApiKey: process.env.RENTCAST_API_KEY || '',
    // Hard cap on RentCast requests per month (default 2, at most 50).
    rentcastMonthlyLimit: monthlyLimit(process.env.RENTCAST_MONTHLY_LIMIT),
    // Nightly encrypted backups to BACKUP_DIR (off unless BACKUP_DIR and BACKUP_PASSPHRASE are set).
    backup: backupConfig(process.env),
    vapidSubject: process.env.VAPID_SUBJECT || 'mailto:budget-app@example.com',
  };
}
