// Budget settings from the Settings screen (domains/budget/budget-settings-service.ts). Only the keys in
// SETTING_DEFAULTS. Built on the settings table's store, limited to its own keys.
import { SETTING_DEFAULTS } from '../../config/constants.ts';
import type { IBudgetSettingsStore } from '../interfaces/budget-settings-store.ts';
import type { ISettingStore } from '../interfaces/setting-store.ts';
import type { SettingRow, BudgetSettingKey } from '../types/setting.ts';

const BUDGET_KEYS: string[] = Object.keys(SETTING_DEFAULTS);

export class BudgetSettingsStore implements IBudgetSettingsStore {
  #settings: ISettingStore;

  constructor(settings: ISettingStore) {
    this.#settings = settings;
  }

  getSavedBudgetSettings(): SettingRow[] {
    return this.#settings.getSettingsWithKeys(BUDGET_KEYS);
  }

  setBudgetSetting(key: BudgetSettingKey, json: string): void {
    if (!BUDGET_KEYS.includes(key)) throw new Error(`Not a budget setting: ${key}`);
    this.#settings.upsertSetting(key, json);
  }
}
