// Encrypted, rotated backups to a folder off the server, their status in Settings and the
// alert when they stop. BackupService (../backup-service.ts) fills these.
import type { BackupSettings, BackupResult, BackupOutcome, BackupStatus, BackupAlert } from '../types/backup.ts';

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
