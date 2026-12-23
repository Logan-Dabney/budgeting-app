import 'dotenv/config';
import { createHash } from 'node:crypto';
import { askLimit, monthlyLimit, backupConfig } from './limits.ts';
import {
  DEFAULT_TIME_ZONE,
  DEFAULT_AUTO_SYNC_HOURS,
  MIN_AUTO_SYNC_HOURS,
  MAX_AUTO_SYNC_HOURS,
  MIN_PASSCODE_LENGTH,
  DEFAULT_ASK_LIMITS,
  PLAID_ENVIRONMENTS,
} from './constants.ts';

// DEMO_MODE=true starts the app with made-up data and no Plaid keys, so people
// can try it in one command. These stand in for the settings it doesn't need.
export const DEMO_PASSCODE = 'demo-passcode';
const DEMO_DEFAULTS = {
  PLAID_CLIENT_ID: 'demo',
  PLAID_SECRET: 'demo',
  APP_PASSCODE: DEMO_PASSCODE,
  // Demo connections store no token, so this only keys what else the server derives from
  // ENCRYPTION_KEY (signed-in sessions). A real ENCRYPTION_KEY still wins.
  ENCRYPTION_KEY: createHash('sha256').update('budgeting-app demo mode').digest('base64'),
};

/** The environment, as process.env holds it. */
export type Env = Record<string, string | undefined>;

export function isDemoMode(env: Env = process.env): boolean {
  return /^(1|true|yes|on)$/i.test(String(env.DEMO_MODE || '').trim());
}

function required(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}. See .env.example.`);
  return value;
}

// The errors below name the setting, never its value: a key pasted on the wrong line would be printed.

// Hours between automatic syncs (limits in constants.ts).
export function autoSyncHours(value: unknown): number {
  if (value == null || String(value).trim() === '') return DEFAULT_AUTO_SYNC_HOURS;
  const hours = Number(value);
  if (!Number.isFinite(hours) || hours < 0) {
    throw new Error(`AUTO_SYNC_HOURS must be a number of hours (0 turns auto-sync off)`);
  }
  if (hours === 0) return 0;
  return Math.min(Math.max(hours, MIN_AUTO_SYNC_HOURS), MAX_AUTO_SYNC_HOURS);
}

/** The settings the server runs with. */
export type Config = ReturnType<typeof loadConfig>;

/**
 * The settings `env` holds: the environment, or the environment with the values saved in the app
 * over it (domains/config/config-service.ts). Throws when a required one is missing or one is
 * wrong. Plaid keys are not required: without them linking and syncing are off.
 */
export function loadConfig(env: Env = process.env) {
  const demo = isDemoMode(env);
  if (demo) {
    env = { ...env, ...Object.fromEntries(Object.entries(DEMO_DEFAULTS).filter(([name]) => !env[name])) };
  }
  const plaidEnv = env.PLAID_ENV || 'sandbox';
  if (!(PLAID_ENVIRONMENTS as readonly string[]).includes(plaidEnv)) {
    throw new Error(`PLAID_ENV must be "sandbox" or "production"`);
  }
  const encryptionKey = Buffer.from(required(env, 'ENCRYPTION_KEY'), 'base64');
  if (encryptionKey.length !== 32) {
    throw new Error('ENCRYPTION_KEY must be 32 bytes, base64 encoded. Generate one with: npm run gen-key');
  }
  const appPasscode = required(env, 'APP_PASSCODE');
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
    plaidClientId: env.PLAID_CLIENT_ID || '',
    plaidSecret: env.PLAID_SECRET || '',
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
    timezone: env.TIMEZONE || DEFAULT_TIME_ZONE,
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

/** The secrets among the settings, for the log to blank (domains/logging/). */
export function getConfigSecrets(config: Config): string[] {
  return [
    config.plaidClientId,
    config.plaidSecret,
    config.anthropicApiKey,
    config.rentcastApiKey,
    config.backup.passphrase,
    config.vapidPrivateKey,
    config.encryptionKey.toString('base64'),
    // Demo mode's built-in passcode is public, and printed at startup.
    config.demoPasscodeHint ? '' : config.appPasscode,
  ].filter((secret) => secret !== undefined && secret !== '');
}
