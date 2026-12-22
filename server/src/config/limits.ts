// Turning the limit settings in the environment into numbers. Only config.ts
// reads the environment; these parsers are kept apart from it (and from the
// features they limit) so a feature can re-check a limit without loading the
// environment, and config.ts needs nothing but these and constants.ts.
import { BACKUP_LIMITS, DEFAULT_RENTCAST_MONTHLY_LIMIT, MAX_RENTCAST_MONTHLY_LIMIT } from './constants.ts';

// A whole number of Ask questions, 0 = no limit.
export function askLimit(value: unknown, fallback: number, name: string): number {
  if (value == null || String(value).trim() === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0)
    throw new Error(`${name} must be a whole number of questions (0 = no limit), got "${value}"`);
  return n;
}

// RentCast requests per month (RENTCAST_MONTHLY_LIMIT): the default when unset
// or not a number, otherwise 0 to 50.
export function monthlyLimit(value: unknown): number {
  const n = Math.floor(Number(value));
  if (value === undefined || value === null || value === '' || !Number.isFinite(n))
    return DEFAULT_RENTCAST_MONTHLY_LIMIT;
  return Math.min(Math.max(n, 0), MAX_RENTCAST_MONTHLY_LIMIT);
}

export interface BackupConfig {
  dir: string;
  passphrase: string;
  hour: number;
  keepDaily: number;
  keepMonthly: number;
}

// Nightly backups (domains/backup/backup-service.ts). Off unless BACKUP_DIR and BACKUP_PASSPHRASE are set.
export function backupConfig(env: Record<string, string | undefined> = process.env): BackupConfig {
  return {
    dir: env.BACKUP_DIR || '',
    passphrase: env.BACKUP_PASSPHRASE || '',
    hour: clampInt(env.BACKUP_HOUR, BACKUP_LIMITS.hour),
    keepDaily: clampInt(env.BACKUP_KEEP_DAILY, BACKUP_LIMITS.keepDaily),
    keepMonthly: clampInt(env.BACKUP_KEEP_MONTHLY, BACKUP_LIMITS.keepMonthly),
  };
}

function clampInt(
  value: string | undefined,
  { min, max, fallback }: { min: number; max: number; fallback: number },
): number {
  const n = Number.parseInt(value ?? '', 10); // unset: NaN, so the fallback
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}
