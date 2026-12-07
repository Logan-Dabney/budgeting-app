// Encrypted, rotated backups to a folder off the server, their status in Settings and the
// alert when they stop. BackupService (../backup-service.ts) fills these.
import type { BackupConfig } from '../../../config/limits.ts';

/** BACKUP_DIR, BACKUP_PASSPHRASE, the hour and how many to keep; anything missing means backups are off. */
export type BackupSettings = Partial<BackupConfig>;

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
export type BackupAlert = { key: string; kind: string; title: string; body: string; url: string };

export interface IReadonlyBackupService {
  /** The last attempt and the last good backup, as saved. */
  getSavedBackupStatus(): Record<string, unknown> & { lastSuccess?: string; lastAttempt?: string };
  getBackupStatus(cfg: BackupSettings | undefined, options?: { now?: Date }): BackupStatus;
  /** One alert per stretch without a good backup; none while they work or are off. */
  getBackupAlerts(cfg: BackupSettings | undefined, options?: { now?: Date; timezone?: string }): BackupAlert[];
}

export interface IBackupService extends IReadonlyBackupService {
  /** Makes one backup now; throws when it can't. */
  runBackup(cfg: BackupSettings, options?: { now?: Date; timezone?: string }): BackupResult;
  /** Makes one backup and records how it went, for the status and the alert. */
  runBackupAndRecord(cfg: BackupSettings, options?: { now?: Date; timezone?: string }): BackupOutcome;
  /** One backup a night at or after the backup hour, retried hourly after a failure; null when none is due. */
  runBackupIfDue(cfg: BackupSettings, options?: { now?: Date; timezone?: string }): BackupOutcome | null;
}
