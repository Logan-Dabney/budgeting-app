// The settings table: one row per key, the value stored as JSON text. Owners
// reach it through the typed stores built on this one, each limited to its own
// keys, so no caller can write a setting that belongs to another.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { ISettingStore } from '../interfaces/setting-store.ts';
import type { SettingRow } from '../types/setting.ts';
import { row, rows } from '../rows.ts';

export class SettingStore implements ISettingStore {
  #value: StatementSync;
  #withKeys: StatementSync;
  #upsert: StatementSync;
  #insert: StatementSync;

  constructor(db: DatabaseSync) {
    this.#value = db.prepare('SELECT value FROM settings WHERE key = ?');
    // The keys arrive as one JSON list, so one statement serves any number of them.
    this.#withKeys = db.prepare('SELECT key, value FROM settings WHERE key IN (SELECT value FROM json_each(?))');
    this.#upsert = db.prepare(
      'INSERT INTO settings (key, value) VALUES (:key, :value) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    );
    this.#insert = db.prepare('INSERT INTO settings (key, value) VALUES (:key, :value)');
  }

  getSettingValue(key: string): string | undefined {
    return row<{ value: string }>(this.#value.get(key))?.value;
  }

  getSettingsWithKeys(keys: readonly string[]): SettingRow[] {
    return rows<SettingRow>(this.#withKeys.all(JSON.stringify(keys)));
  }

  upsertSetting(key: string, json: string): void {
    this.#upsert.run({ key, value: json });
  }

  insertSetting(key: string, json: string): void {
    this.#insert.run({ key, value: json });
  }
}
