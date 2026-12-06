// How the last backups went (domains/backup/backup.ts). Values are JSON text; the owner parses
// them.

export interface IReadonlyBackupStatusStore {
  getBackupStatus(): string | undefined;
}

export interface IBackupStatusStore extends IReadonlyBackupStatusStore {
  setBackupStatus(json: string): void;
}
