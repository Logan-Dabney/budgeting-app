// The app_config table: service settings saved in the app, over the ones in server/.env. Only
// ConfigService (domains/config/config-service.ts) uses it: it encrypts secrets before they get
// here and decrypts them after, so this store saves and returns values as it is given them.
import type { AppConfigRow } from '../types/app-config.ts';

export interface IReadonlyAppConfigStore {
  /** Every saved setting, secrets still encrypted. */
  getAppConfigRows(): AppConfigRow[];
}

export interface IAppConfigStore extends IReadonlyAppConfigStore {
  upsertAppConfigValue(key: string, value: string): void;
  /** Nothing happens when the setting isn't saved. */
  deleteAppConfigValue(key: string): void;
}
