// The web push keys made on first start (domains/alerts/push-service.ts): saved once, never changed. Built
// on the settings table's store, limited to its own keys.
import type { IVapidKeyStore } from '../interfaces/vapid-key-store.ts';
import { SETTING_KEYS } from '../../config/constants.ts';
import type { ISettingStore } from '../interfaces/setting-store.ts';

export class VapidKeyStore implements IVapidKeyStore {
  #settings: ISettingStore;

  constructor(settings: ISettingStore) {
    this.#settings = settings;
  }

  getVapidKeys(): string | undefined {
    return this.#settings.getSettingValue(SETTING_KEYS.vapidKeys);
  }

  insertVapidKeys(json: string): void {
    this.#settings.insertSetting(SETTING_KEYS.vapidKeys, json);
  }
}
