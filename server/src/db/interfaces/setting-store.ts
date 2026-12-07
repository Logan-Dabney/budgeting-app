// The settings table, by key. Callers use the typed stores built on it
// (budget-settings-store.ts and the others), which only reach their own keys.
import type { SettingRow } from '../types/setting.ts';

export interface IReadonlySettingStore {
  /** The JSON text saved under key, if any. */
  getSettingValue(key: string): string | undefined;
  /** The saved rows for these keys (keys with nothing saved are left out). */
  getSettingsWithKeys(keys: readonly string[]): SettingRow[];
}

export interface ISettingStore extends IReadonlySettingStore {
  /** Saves json under key, replacing what was there. */
  upsertSetting(key: string, json: string): void;
  /** Saves json under a key that has nothing yet; throws if it has. */
  insertSetting(key: string, json: string): void;
}
