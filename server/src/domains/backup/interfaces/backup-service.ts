// Encrypted, rotated backups to a folder off the server, their status in Settings and the
// alert when they stop. BackupService (../backup-service.ts) fills these.
import type {
  BackupSettings,
  BackupResult,
  BackupOutcome,
  BackupStatus,
  BackupAlert,
  SavedBackupStatus,
} from '../types/backup.ts';

export interface IReadonlyBackupService {
  /** The last attempt and the last good backup, as saved. */
  getSavedBackupStatus(): SavedBackupStatus;
  getBackupStatus(cfg: BackupSettings | undefined): BackupStatus;
  /** One alert per stretch without a good backup; none while they work or are off. */
  getBackupAlerts(cfg: BackupSettings | undefined): BackupAlert[];
}

export interface IBackupService extends IReadonlyBackupService {
  /** Makes one backup now; throws when it can't. */
  runBackup(cfg: BackupSettings): BackupResult;
  /** Makes one backup and records how it went, for the status and the alert. */
  runBackupAndRecord(cfg: BackupSettings): BackupOutcome;
  /** One backup a night at or after the backup hour, retried hourly after a failure; null when none is due. */
  runBackupIfDue(cfg: BackupSettings): BackupOutcome | null;
}
