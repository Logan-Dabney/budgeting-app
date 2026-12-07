// Budget settings from the Settings screen (domains/budget/budget-settings-service.ts). Only the keys in
// SETTING_DEFAULTS. Values are JSON text; the owner parses them.
import type { SettingRow, BudgetSettingKey } from '../types/setting.ts';

export interface IReadonlyBudgetSettingsStore {
  /** Every budget setting that has been saved. */
  getSavedBudgetSettings(): SettingRow[];
}

export interface IBudgetSettingsStore extends IReadonlyBudgetSettingsStore {
  /** Saves one budget setting; refuses any other key. */
  setBudgetSetting(key: BudgetSettingKey, json: string): void;
}
