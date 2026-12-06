// The settings table: one row per key, the value stored as JSON text. Each
// owner gets its own part with only its own keys, so no caller can write a
// setting that belongs to another (the budget part can't touch the VAPID
// keys, say). Values go in and come out as JSON text; the owner parses them.
import type { DatabaseSync } from 'node:sqlite';
import { SETTING_DEFAULTS } from '../../config/constants.ts';

export type BudgetSettingKey = keyof typeof SETTING_DEFAULTS;
export type TaxSettingKey = 'tax_filing_status' | `tax_entered_${number}`;

/** Budget settings from the Settings screen (domains/budget/settings.ts). */
export interface BudgetSettingsStore {
  /** Every saved budget setting. */
  all(): { key: string; value: string }[];
  /** Saves one budget setting; refuses any other key. */
  put(key: BudgetSettingKey, json: string): void;
}

/** One JSON value under a key only its owner uses. */
export interface SettingStore {
  get(): string | undefined;
  put(json: string): void;
}

/** The web push keys made on first start (domains/alerts/push.ts). Saved once, never changed. */
export interface VapidStore {
  get(): string | undefined;
  insert(json: string): void;
}

/** Filing status and the numbers entered from tax forms, per year (domains/taxes/taxes.ts). */
export interface TaxSettingsStore {
  get(key: TaxSettingKey): string | undefined;
  put(key: TaxSettingKey, json: string): void;
}

const BUDGET_KEYS = Object.keys(SETTING_DEFAULTS);
const TAX_KEY = /^tax_(filing_status|entered_\d{4})$/;

export function settingsData(db: DatabaseSync) {
  const read = db.prepare('SELECT value FROM settings WHERE key = ?');
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  const readBudget = db.prepare(
    `SELECT key, value FROM settings WHERE key IN (${BUDGET_KEYS.map(() => '?').join(', ')})`,
  );
  const insertVapid = db.prepare("INSERT INTO settings (key, value) VALUES ('vapid', ?)");

  const value = (key: string) => read.get(key)?.value as string | undefined;
  const keyed = (key: string): SettingStore => ({ get: () => value(key), put: (json) => void upsert.run(key, json) });

  return {
    budget: {
      all: () => readBudget.all(...BUDGET_KEYS) as { key: string; value: string }[],
      put(key, json) {
        if (!BUDGET_KEYS.includes(key)) throw new Error(`Not a budget setting: ${key}`);
        upsert.run(key, json);
      },
    },
    vapid: { get: () => value('vapid'), insert: (json) => void insertVapid.run(json) },
    backupStatus: keyed('backup.status'),
    retirementPlan: keyed('retirementPlan'),
    tax: {
      get(key) {
        if (!TAX_KEY.test(key)) throw new Error(`Not a tax setting: ${key}`);
        return value(key);
      },
      put(key, json) {
        if (!TAX_KEY.test(key)) throw new Error(`Not a tax setting: ${key}`);
        upsert.run(key, json);
      },
    },
  } satisfies {
    budget: BudgetSettingsStore;
    vapid: VapidStore;
    backupStatus: SettingStore;
    retirementPlan: SettingStore;
    tax: TaxSettingsStore;
  };
}
