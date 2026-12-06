import 'dotenv/config';
import { MIN_PASSCODE_LENGTH } from './security.js';
import { monthlyLimit } from './homevalue.js';
import { backupConfig } from './backup.js';
import { askLimit, DEFAULT_ASK_LIMITS } from './asklimit.js';
import { createHash } from 'node:crypto';
import { isSessionShaped } from './passkeys.js';
import { DEFAULT_AUTO_SYNC_HOURS, MIN_AUTO_SYNC_HOURS, MAX_AUTO_SYNC_HOURS } from './constants.js';

// DEMO_MODE=true starts the app with made-up data and no Plaid keys, so people
// can try it in one command. These stand in for the settings it doesn't need.
export const DEMO_PASSCODE = 'demo-passcode';
const DEMO_DEFAULTS = {
  PLAID_CLIENT_ID: 'demo',
  PLAID_SECRET: 'demo',
  APP_PASSCODE: DEMO_PASSCODE,
  // Only protects the fake "demo" Plaid tokens. A real ENCRYPTION_KEY still wins.
  ENCRYPTION_KEY: createHash('sha256').update('budgeting-app demo mode').digest('base64'),
};

export function isDemoMode(env = process.env) {
  return /^(1|true|yes|on)$/i.test(String(env.DEMO_MODE || '').trim());
}

function required(env, name) {
  const value = env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}. See .env.example.`);
  return value;
}

// Hours between automatic syncs (limits in constants.js).
export function autoSyncHours(value) {
  if (value == null || String(value).trim() === '') return DEFAULT_AUTO_SYNC_HOURS;
  const hours = Number(value);
  if (!Number.isFinite(hours) || hours < 0) {
    throw new Error(`AUTO_SYNC_HOURS must be a number of hours (0 turns auto-sync off), got "${value}"`);
  }
  if (hours === 0) return 0;
  return Math.min(Math.max(hours, MIN_AUTO_SYNC_HOURS), MAX_AUTO_SYNC_HOURS);
}

export function loadConfig(env = process.env) {
  const demo = isDemoMode(env);
  if (demo) {
    env = { ...env, ...Object.fromEntries(Object.entries(DEMO_DEFAULTS).filter(([name]) => !env[name])) };
  }
  const plaidEnv = env.PLAID_ENV || 'sandbox';
  if (!['sandbox', 'production'].includes(plaidEnv)) {
    throw new Error(`PLAID_ENV must be "sandbox" or "production", got "${plaidEnv}"`);
  }
  const encryptionKey = Buffer.from(required(env, 'ENCRYPTION_KEY'), 'base64');
  if (encryptionKey.length !== 32) {
    throw new Error('ENCRYPTION_KEY must be 32 bytes, base64 encoded. Generate one with: npm run gen-key');
  }
  const appPasscode = required(env, 'APP_PASSCODE');
  if (isSessionShaped(appPasscode)) {
    throw new Error(
      'APP_PASSCODE has the exact shape of a Face ID session token. Pick another: npm run gen-key makes one.',
    );
  }
  if (appPasscode.length < MIN_PASSCODE_LENGTH) {
    throw new Error(
      `APP_PASSCODE must be at least ${MIN_PASSCODE_LENGTH} characters. A long random one is best: npm run gen-key makes one.`,
    );
  }
  return {
    demo,
    // Show the demo passcode on the lock screen only when it's the built-in one.
    demoPasscodeHint: demo && appPasscode === DEMO_PASSCODE ? DEMO_PASSCODE : '',
    // Only this computer can reach the server unless HOST says otherwise.
    // tailscale serve forwards from the tailnet to 127.0.0.1, so this is enough.
    host: env.HOST || '127.0.0.1',
    port: Number(env.PORT || 8787),
    plaidClientId: required(env, 'PLAID_CLIENT_ID'),
    plaidSecret: required(env, 'PLAID_SECRET'),
    plaidEnv,
    plaidRedirectUri: env.PLAID_REDIRECT_URI || undefined,
    appPasscode,
    encryptionKey,
    databasePath: env.DATABASE_PATH || './data/budget.db',
    autoSyncHours: autoSyncHours(env.AUTO_SYNC_HOURS),
    corsOrigin: env.CORS_ORIGIN || '',
    // The address you open the app at, e.g. https://my-pc.tail1234.ts.net.
    // Optional: pins Face ID to that address instead of trusting the browser's Origin header.
    appOrigin: (env.APP_ORIGIN || '').replace(/\/+$/, ''),
    // "Today", month boundaries and the Sunday digest use this time zone.
    timezone: env.TIMEZONE || 'America/Denver',
    vapidPublicKey: env.VAPID_PUBLIC_KEY || '',
    vapidPrivateKey: env.VAPID_PRIVATE_KEY || '',
    // "Ask your budget" is off unless this is set.
    anthropicApiKey: env.ANTHROPIC_API_KEY || '',
    anthropicModel: env.ANTHROPIC_MODEL || '',
    // Most Ask questions per hour and per day (0 = no limit).
    askLimits: {
      perHour: askLimit(env.ASK_LIMIT_PER_HOUR, DEFAULT_ASK_LIMITS.perHour, 'ASK_LIMIT_PER_HOUR'),
      perDay: askLimit(env.ASK_LIMIT_PER_DAY, DEFAULT_ASK_LIMITS.perDay, 'ASK_LIMIT_PER_DAY'),
    },
    // Home value estimates (free plan: 50 requests a month). Off unless set.
    rentcastApiKey: env.RENTCAST_API_KEY || '',
    // Hard cap on RentCast requests per month (default 2, at most 50).
    rentcastMonthlyLimit: monthlyLimit(env.RENTCAST_MONTHLY_LIMIT),
    // Nightly encrypted backups to BACKUP_DIR (off unless BACKUP_DIR and BACKUP_PASSPHRASE are set).
    backup: backupConfig(env),
    vapidSubject: env.VAPID_SUBJECT || 'mailto:budget-app@example.com',
  };
}
