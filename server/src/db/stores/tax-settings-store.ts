// Filing status and the numbers entered from tax forms, per year (domains/taxes/tax-service.ts). Built on
// the settings table's store, limited to its own keys.
import type { ITaxSettingsStore } from '../interfaces/tax-settings-store.ts';
import type { ISettingStore } from '../interfaces/setting-store.ts';
import type { TaxSettingKey } from '../types/setting.ts';
import { TAX_SETTING_KEY } from '../../config/constants.ts';

const taxKey = (key: string) => {
  if (!TAX_SETTING_KEY.test(key)) throw new Error(`Not a tax setting: ${key}`);
  return key;
};

export class TaxSettingsStore implements ITaxSettingsStore {
  #settings: ISettingStore;

  constructor(settings: ISettingStore) {
    this.#settings = settings;
  }

  getTaxSetting(key: TaxSettingKey): string | undefined {
    return this.#settings.getSettingValue(taxKey(key));
  }

  setTaxSetting(key: TaxSettingKey, json: string): void {
    this.#settings.upsertSetting(taxKey(key), json);
  }
}
