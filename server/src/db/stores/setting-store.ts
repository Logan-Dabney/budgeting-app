// The settings table: one row per key, the value stored as JSON text. Owners
// reach it through the typed stores built on this one, each limited to its own
// keys, so no caller can write a setting that belongs to another.
import type { ISettingStore } from '../interfaces/setting-store.ts';
import type { SettingRow } from '../types/setting.ts';
import { UsesDatabase } from '../database.ts';

export class SettingStore extends UsesDatabase implements ISettingStore {
  #value = this.db.prepare<[key: string], { value: string }>('SELECT value FROM settings WHERE key = ?');
  // The keys arrive as one JSON list, so one statement serves any number of them.
  #withKeys = this.db.prepare<[keys: string], SettingRow>(
    'SELECT key, value FROM settings WHERE key IN (SELECT value FROM json_each(?))',
  );
  #upsert = this.db.prepare<{ key: string; value: string }>(
    'INSERT INTO settings (key, value) VALUES (:key, :value) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  #insert = this.db.prepare<{ key: string; value: string }>('INSERT INTO settings (key, value) VALUES (:key, :value)');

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
