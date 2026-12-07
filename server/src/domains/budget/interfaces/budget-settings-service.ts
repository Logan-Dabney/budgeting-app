// The budget settings from the Settings screen. BudgetSettingsService
// (../budget-settings-service.ts) fills these.
import type { SETTING_DEFAULTS } from '../../../config/constants.ts';

/** Every budget setting, the saved value or its default. */
export type BudgetSettings = { -readonly [K in keyof typeof SETTING_DEFAULTS]: (typeof SETTING_DEFAULTS)[K] };

export interface IReadonlyBudgetSettingsService {
  /** Every setting: the saved value, or the default when none was saved. */
  getBudgetSettings(): BudgetSettings;
}

export interface IBudgetSettingsService extends IReadonlyBudgetSettingsService {
  /**
   * Saves the known settings in `values` (others are ignored; a choice not on its list or a
   * number that isn't one is skipped); returns every setting.
   */
  saveBudgetSettings(values: Record<string, unknown>): BudgetSettings;
}
