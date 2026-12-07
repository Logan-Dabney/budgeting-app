// How the last backups went (domains/backup/backup-service.ts). Built on the settings table's store,
// limited to its own keys.
import type { IBackupStatusStore } from '../interfaces/backup-status-store.ts';
import { SETTING_KEYS } from '../../config/constants.ts';
import type { ISettingStore } from '../interfaces/setting-store.ts';

export class BackupStatusStore implements IBackupStatusStore {
  #settings: ISettingStore;

  constructor(settings: ISettingStore) {
    this.#settings = settings;
  }

  getBackupStatus(): string | undefined {
    return this.#settings.getSettingValue(SETTING_KEYS.backupStatus);
  }

  setBackupStatus(json: string): void {
    this.#settings.upsertSetting(SETTING_KEYS.backupStatus, json);
  }
}
