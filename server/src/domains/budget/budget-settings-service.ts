// Budget settings from the Settings screen, with their defaults (config/constants.ts).
// Kept apart from the budget and month-end services so the planners that read them (debt,
// mortgage payoff, calendar, alerts) don't need the month-end code that uses them.
import { SETTING_DEFAULTS, SETTING_CHOICES } from '../../config/constants.ts';
import type { Data } from '../../db/index.ts';
import type { IBudgetSettingsStore } from '../../db/interfaces/budget-settings-store.ts';
import type { IBudgetSettingsService } from './interfaces/budget-settings-service.ts';
import type { BudgetSettings } from './types/budget-settings.ts';

export class BudgetSettingsService implements IBudgetSettingsService {
  #budgetSettingsStore: IBudgetSettingsStore;

  constructor({ budgetSettingsStore }: { budgetSettingsStore: IBudgetSettingsStore }) {
    this.#budgetSettingsStore = budgetSettingsStore;
  }

  getBudgetSettings(): BudgetSettings {
    const rows = this.#budgetSettingsStore.getSavedBudgetSettings();
    const s = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));
    return Object.fromEntries(Object.entries(SETTING_DEFAULTS).map(([k, v]) => [k, s[k] ?? v])) as BudgetSettings;
  }

  saveBudgetSettings(values: Record<string, unknown>): BudgetSettings {
    const store = this.#budgetSettingsStore;
    for (const [key, def] of Object.entries(SETTING_DEFAULTS)) {
      if (values[key] === undefined) continue;
      if (typeof def === 'string') {
        if (SETTING_CHOICES[key]?.includes(values[key]))
          store.setBudgetSetting(key as keyof BudgetSettings, JSON.stringify(values[key]));
        continue;
      }
      const value = typeof def === 'boolean' ? Boolean(values[key]) : Number(values[key]);
      if (typeof value === 'number' && !Number.isFinite(value)) continue;
      store.setBudgetSetting(key as keyof BudgetSettings, JSON.stringify(value));
    }
    return this.getBudgetSettings();
  }
}

/**
 * Temporary, until follow-up PR 13: the planners (debt, mortgage payoff, bill calendar) and
 * the monthly report still take the `data` bag, so they build the settings service from it
 * for the call. The services the server runs are built once in wiring.ts.
 */
export function buildLegacyBudgetSettingsService(data: Data): BudgetSettingsService {
  return new BudgetSettingsService({ budgetSettingsStore: data.settings.budget });
}
