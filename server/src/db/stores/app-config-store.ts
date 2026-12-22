// The app_config table. Statements run inside whatever transaction the caller has open.
// Secrets are saved and returned as given: already encrypted (see interfaces/app-config-store.ts).
import type { IAppConfigStore } from '../interfaces/app-config-store.ts';
import type { AppConfigRow } from '../types/app-config.ts';
import { BaseStore } from './base-store.ts';

export class AppConfigStore extends BaseStore implements IAppConfigStore {
  #rows = this.db.prepare<[], AppConfigRow>('SELECT key, value, updated_at FROM app_config ORDER BY key');
  #upsert = this.db.prepare<{ key: string; value: string }>(`
      INSERT INTO app_config (key, value) VALUES (:key, :value)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`);
  #delete = this.db.prepare<[key: string]>('DELETE FROM app_config WHERE key = ?');

  getAppConfigRows(): AppConfigRow[] {
    return this.#rows.all();
  }

  upsertAppConfigValue(key: string, value: string): void {
    this.#upsert.run({ key, value });
  }

  deleteAppConfigValue(key: string): void {
    this.#delete.run(key);
  }
}
