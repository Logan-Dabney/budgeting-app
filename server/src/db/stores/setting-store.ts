// The settings table: one row per key, the value stored as JSON text. Owners
// reach it through the typed stores built on this one, each limited to its own
// keys, so no caller can write a setting that belongs to another.
import type { DatabaseSync } from 'node:sqlite';
import type { ISettingStore } from '../interfaces/setting-store.ts';
import type { SettingRow } from '../types/setting.ts';
import { Statement } from '../statement.ts';

export class SettingStore implements ISettingStore {
  #value: Statement<[key: string], { value: string }>;
  #withKeys: Statement<[keys: string], SettingRow>;
  #upsert: Statement<{ key: string; value: string }>;
  #insert: Statement<{ key: string; value: string }>;

  constructor(db: DatabaseSync) {
    this.#value = new Statement(db, 'SELECT value FROM settings WHERE key = ?');
    // The keys arrive as one JSON list, so one statement serves any number of them.
    this.#withKeys = new Statement(db, 'SELECT key, value FROM settings WHERE key IN (SELECT value FROM json_each(?))');
    this.#upsert = new Statement(
      db,
      'INSERT INTO settings (key, value) VALUES (:key, :value) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    );
    this.#insert = new Statement(db, 'INSERT INTO settings (key, value) VALUES (:key, :value)');
  }

  getSettingValue(key: string): string | undefined {
    return this.#value.get(key)?.value;
  }

  getSettingsWithKeys(keys: readonly string[]): SettingRow[] {
    return this.#withKeys.all(JSON.stringify(keys));
  }

  upsertSetting(key: string, json: string): void {
    this.#upsert.run({ key, value: json });
  }

  insertSetting(key: string, json: string): void {
    this.#insert.run({ key, value: json });
  }
}
