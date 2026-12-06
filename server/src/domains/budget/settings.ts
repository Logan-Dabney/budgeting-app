// Budget settings from the Settings screen, with their defaults (config/constants.ts).
// Kept apart from domains/budget/budget.ts so the planners that read them (debt, mortgage
// payoff, calendar, alerts) don't import the month-end code that uses them.
import { SETTING_DEFAULTS, SETTING_CHOICES } from '../../config/constants.ts';
import type { Data } from '../../db/index.ts';

export type BudgetSettings = { -readonly [K in keyof typeof SETTING_DEFAULTS]: (typeof SETTING_DEFAULTS)[K] };

export function getSettings(data: Data): BudgetSettings {
  const rows = data.settings.budget.all();
  const s = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));
  return Object.fromEntries(Object.entries(SETTING_DEFAULTS).map(([k, v]) => [k, s[k] ?? v])) as BudgetSettings;
}

export function saveSettings(data: Data, values: Record<string, unknown>): BudgetSettings {
  const stmt = data.settings.budget;
  for (const [key, def] of Object.entries(SETTING_DEFAULTS)) {
    if (values[key] === undefined) continue;
    if (typeof def === 'string') {
      if (SETTING_CHOICES[key]?.includes(values[key]))
        stmt.put(key as keyof BudgetSettings, JSON.stringify(values[key]));
      continue;
    }
    const value = typeof def === 'boolean' ? Boolean(values[key]) : Number(values[key]);
    if (typeof value === 'number' && !Number.isFinite(value)) continue;
    stmt.put(key as keyof BudgetSettings, JSON.stringify(value));
  }
  return getSettings(data);
}
