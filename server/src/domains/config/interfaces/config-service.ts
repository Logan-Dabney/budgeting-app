// The service settings in effect: what is saved in the app, over server/.env, over the built-in
// defaults. ConfigService (../config-service.ts) fills these.
import type { Config } from '../../../config/config.ts';
import type { AppConfigKey } from '../../../config/app-config.ts';
import type { AlertCandidate } from '../../alerts/types/alert.ts';
import type { ConfigProblem } from '../types/config.ts';

export interface IReadonlyConfigService {
  /** The settings in effect now. Ask again rather than keep the result: a save changes it. */
  getConfig(): Config;
  /** Saved settings that can't be read or no longer pass their check. */
  getConfigProblems(): ConfigProblem[];
  /** Alerts to raise while saved settings can't be used, or banks are linked with no Plaid keys. */
  getConfigAlerts(today: string): AlertCandidate[];
  /** The names of the settings saved in the app, for the startup log. */
  getSavedConfigKeys(): AppConfigKey[];
}

export interface IConfigService extends IReadonlyConfigService {
  /**
   * Checks and saves settings, all or none. `changes` is what the app sent: setting names with
   * text, or null to remove the saved value. An error names the setting, never the value.
   * Don't call it inside a transaction: getConfig would keep a value the rollback undid.
   */
  saveConfigValues(changes: unknown): void;
}
