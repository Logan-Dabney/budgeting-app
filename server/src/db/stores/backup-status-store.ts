// How the last backups went (domains/backup/backup-service.ts). Built on the settings table's store,
// limited to its own keys.
import type { IBackupStatusStore } from '../interfaces/backup-status-store.ts';
import type { ISettingStore } from '../interfaces/setting-store.ts';

export class BackupStatusStore implements IBackupStatusStore {
  #settings: ISettingStore;

  constructor(settings: ISettingStore) {
    this.#settings = settings;
  }

  getBackupStatus(): string | undefined {
    return this.#settings.getSettingValue('backup.status');
  }

  setBackupStatus(json: string): void {
    this.#settings.upsertSetting('backup.status', json);
  }
}
