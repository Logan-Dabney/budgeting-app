// Rows of the settings table: one per key, the value stored as JSON text.
import type { SETTING_DEFAULTS } from '../../config/constants.ts';

export type SettingRow = { key: string; value: string };

/** The keys the Settings screen saves (their defaults are in config/constants.ts). */
export type BudgetSettingKey = keyof typeof SETTING_DEFAULTS;

/** Filing status, and the numbers entered from one year's tax forms. */
export type TaxSettingKey = 'tax_filing_status' | `tax_entered_${number}`;
