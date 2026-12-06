// Budget settings from the Settings screen, with their defaults (config/constants.ts).
// Kept apart from domains/budget/budget.ts so the planners that read them (debt, mortgage
// payoff, calendar, alerts) don't import the month-end code that uses them.
import { SETTING_DEFAULTS, SETTING_CHOICES } from '../../config/constants.ts';
import { dataFor } from '../../db/index.ts';
import type { DatabaseSync } from 'node:sqlite';

export type BudgetSettings = { -readonly [K in keyof typeof SETTING_DEFAULTS]: (typeof SETTING_DEFAULTS)[K] };

export function getSettings(db: DatabaseSync): BudgetSettings {
  const rows = dataFor(db).settings.budget.all();
  const s = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));
  return Object.fromEntries(Object.entries(SETTING_DEFAULTS).map(([k, v]) => [k, s[k] ?? v])) as BudgetSettings;
}

export function saveSettings(db: DatabaseSync, values: Record<string, unknown>): BudgetSettings {
  const stmt = dataFor(db).settings.budget;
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
  return getSettings(db);
}
