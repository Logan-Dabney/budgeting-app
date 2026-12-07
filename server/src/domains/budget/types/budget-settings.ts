// The shapes BudgetSettingsService takes and returns (../interfaces/budget-settings-service.ts).
import type { SETTING_DEFAULTS } from '../../../config/constants.ts';

/** Every budget setting, the saved value or its default. */
export type BudgetSettings = { -readonly [K in keyof typeof SETTING_DEFAULTS]: (typeof SETTING_DEFAULTS)[K] };
