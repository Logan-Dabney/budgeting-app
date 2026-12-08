// The shapes BackupService takes and returns (../interfaces/backup-service.ts).
import type { BackupConfig } from '../../../config/limits.ts';
import type { AlertKind } from '../../../db/types/alert.ts';

/** BACKUP_DIR, BACKUP_PASSPHRASE, the hour and how many to keep; anything missing means backups are off. */
export type BackupSettings = Partial<BackupConfig>;

/** A backup file in the backup folder: its name, the day and time in it, and its size. */
export type BackupFile = { name: string; date: string; time: string; size: number };

/** The last attempt and the last good backup, as saved (JSON written by BackupService only). */
export type SavedBackupStatus = {
  lastAttempt?: string;
  lastSuccess?: string;
  lastError?: string | null;
  lastFile?: string;
  lastSize?: number;
};

/** One backup written: its file name, size, and the old ones removed. */
export type BackupResult = { file: string; size: number; deleted: string[] };

/** How a backup that was recorded went. */
export type BackupOutcome = ({ ok: true; error?: undefined } & BackupResult) | { ok: false; error: string };

/** What Settings shows about backups. */
export type BackupStatus = {
  enabled: boolean;
  problem: string | null;
  hour: number;
  keepDaily: number | undefined;
  keepMonthly: number | undefined;
  lastSuccess: string | null;
  lastAttempt: string | null;
  lastError: string | null;
  lastFile: string | null;
  lastSize: number | null;
  count: number;
  totalSize: number;
  stale: boolean;
};

/** The alert raised when backups haven't worked for a while. */
export type BackupAlert = { key: string; kind: AlertKind; title: string; body: string; url: string };
