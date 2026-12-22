// The service settings in effect (issue #103): values saved in the app win over server/.env,
// which wins over the built-in defaults. This service is the only reader and writer of the
// app_config table.
//
// A saved value that can't be used (ENCRYPTION_KEY changed, say) never falls back to .env: an
// older key, passphrase or spending limit there would take over without a word. Its whole group
// is off until it is entered again. The general settings hold nothing that could do harm, so
// those do fall back.
import {
  APP_CONFIG_KEYS,
  APP_CONFIG_SETTINGS,
  isAppConfigKey,
  isSecretSetting,
  settingNeedsPasscode,
} from '../../config/app-config.ts';
import type { AppConfigGroup, AppConfigKey } from '../../config/app-config.ts';
import { loadConfig } from '../../config/config.ts';
import type { Config, Env } from '../../config/config.ts';
import type { IAppConfigStore } from '../../db/interfaces/app-config-store.ts';
import type { IReadonlyLinkStore } from '../../db/interfaces/link-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import { decrypt, encrypt } from '../../utils/crypto.ts';
import { HttpError, badRequest } from '../../utils/http-errors.ts';
import { isObject } from '../../utils/values.ts';
import { configValueProblem } from './checks.ts';
import type { AlertCandidate } from '../alerts/types/alert.ts';
import type { IConfigService } from './interfaces/config-service.ts';
import type { ConfigChanges, ConfigProblem, SavedConfig } from './types/config.ts';
import type { ConfigSetting, ConfigSettings } from '../../../../shared/types/config.ts';

// What a secret is encrypted with besides the key, so a value copied to another setting's row
// (or a bank token copied here) doesn't decrypt.
const secretContext = (key: AppConfigKey): string => `app_config:${key}`;

// What the alert says when a group's saved settings can't be used.
const GROUP_OFF: Record<AppConfigGroup, { title: string; until: string }> = {
  plaid: { title: 'Bank syncing is off', until: 'Your banks stop updating until they are entered again.' },
  ask: { title: 'Ask is off', until: 'Ask is off until they are entered again.' },
  home: {
    title: 'Home value updates are off',
    until: "Your home's value stops updating until they are entered again.",
  },
  backups: { title: 'Backups are off', until: 'No backup is made until they are entered again.' },
  general: { title: 'A saved setting is not in use', until: 'The server .env or the usual value is used instead.' },
};

// Where each setting ends up in the config, to show the one in use.
const CONFIG_VALUES: Record<AppConfigKey, (config: Config) => string | number | undefined> = {
  PLAID_CLIENT_ID: (c) => c.plaidClientId,
  PLAID_SECRET: (c) => c.plaidSecret,
  PLAID_ENV: (c) => c.plaidEnv,
  PLAID_REDIRECT_URI: (c) => c.plaidRedirectUri,
  ANTHROPIC_API_KEY: (c) => c.anthropicApiKey,
  ANTHROPIC_MODEL: (c) => c.anthropicModel,
  ASK_LIMIT_PER_HOUR: (c) => c.askLimits.perHour,
  ASK_LIMIT_PER_DAY: (c) => c.askLimits.perDay,
  RENTCAST_API_KEY: (c) => c.rentcastApiKey,
  RENTCAST_MONTHLY_LIMIT: (c) => c.rentcastMonthlyLimit,
  BACKUP_PASSPHRASE: (c) => c.backup.passphrase,
  BACKUP_HOUR: (c) => c.backup.hour,
  BACKUP_KEEP_DAILY: (c) => c.backup.keepDaily,
  BACKUP_KEEP_MONTHLY: (c) => c.backup.keepMonthly,
  AUTO_SYNC_HOURS: (c) => c.autoSyncHours,
  TIMEZONE: (c) => c.timezone,
  VAPID_SUBJECT: (c) => c.vapidSubject,
};

// Four characters of a shorter key would give too much of it away.
const MIN_LENGTH_FOR_LAST4 = 12;

export class ConfigService implements IConfigService {
  #appConfigStore: IAppConfigStore;
  #transactionRunner: ITransactionRunner;
  #readonlyLinkStore: IReadonlyLinkStore;
  #env: Env;
  /** What .env alone gives. It doesn't change while the server runs. */
  #envConfig: Config;
  #encryptionKey: Buffer;
  #demo: boolean;
  #current: { config: Config; problems: ConfigProblem[] };

  constructor({
    appConfigStore,
    transactionRunner,
    readonlyLinkStore,
    env,
  }: {
    appConfigStore: IAppConfigStore;
    transactionRunner: ITransactionRunner;
    readonlyLinkStore: IReadonlyLinkStore;
    /** The environment (server/.env), as loadConfig reads it. */
    env: Env;
  }) {
    this.#appConfigStore = appConfigStore;
    this.#transactionRunner = transactionRunner;
    this.#readonlyLinkStore = readonlyLinkStore;
    this.#env = env;
    this.#envConfig = loadConfig(env);
    this.#encryptionKey = this.#envConfig.encryptionKey;
    this.#demo = this.#envConfig.demo;
    this.#current = this.#readConfig();
  }

  getConfig(): Config {
    return this.#current.config;
  }

  getConfigProblems(): ConfigProblem[] {
    return this.#current.problems;
  }

  getConfigAlerts(today: string): AlertCandidate[] {
    const alert = (group: AppConfigGroup, body: string): AlertCandidate => ({
      // At most one a month for each group while it lasts.
      key: `setup-${group}-${today.slice(0, 7)}`,
      kind: 'setup',
      title: GROUP_OFF[group].title,
      body,
      url: '#/settings',
    });
    const { config, problems } = this.#current;
    const alerts = problems.map(({ group, keys }) =>
      alert(group, `Saved settings that can't be used: ${keys.join(', ')}. ${GROUP_OFF[group].until}`),
    );
    const noPlaid = !config.plaidClientId || !config.plaidSecret;
    if (noPlaid && !problems.some((p) => p.group === 'plaid') && this.#readonlyLinkStore.getSyncableLinks().length)
      alerts.push(alert('plaid', `The Plaid keys are missing. ${GROUP_OFF.plaid.until}`));
    return alerts;
  }

  getSavedConfigKeys(): AppConfigKey[] {
    if (this.#demo) return [];
    return this.#appConfigStore
      .getAppConfigRows()
      .map((row) => row.key)
      .filter(isAppConfigKey);
  }

  getConfigSettings(): ConfigSettings {
    if (this.#demo) return { editable: false, settings: [] };
    const { values, unusable } = this.#readSaved();
    const settings = APP_CONFIG_KEYS.map((key): ConfigSetting => {
      const { group } = APP_CONFIG_SETTINGS[key];
      const secret = isSecretSetting(key);
      const inEnv = Boolean(this.#env[key]);
      const isUnusable = unusable.has(key);
      const setting: ConfigSetting = {
        key,
        group,
        secret,
        needsPasscode: settingNeedsPasscode(key),
        source: isUnusable || values[key] !== undefined ? 'app' : inEnv ? 'env' : 'default',
        inEnv,
        unusable: isUnusable,
      };
      if (isUnusable) return setting;
      const value = values[key] ?? String(CONFIG_VALUES[key](this.#envConfig) ?? '');
      if (!secret) setting.value = value;
      else if (key !== 'BACKUP_PASSPHRASE' && value.length >= MIN_LENGTH_FOR_LAST4) setting.last4 = value.slice(-4);
      return setting;
    });
    return { editable: true, settings };
  }

  needsPasscode(changes: unknown): boolean {
    const checked = this.#checkChanges(changes);
    return APP_CONFIG_KEYS.some((key) => checked[key] !== undefined && settingNeedsPasscode(key));
  }

  getBanksAtRisk(changes: unknown): string[] {
    const now = this.#current.config;
    // Nothing syncs now, so a save can't stop it, and asking would be in the way of putting it right.
    if (!now.plaidClientId || !now.plaidSecret) return [];
    if (!this.#changesPlaidAccount(this.#checkChanges(changes))) return [];
    return this.#readonlyLinkStore.getSyncableLinks().map((link) => link.institution_name || 'A linked bank');
  }

  saveConfigValues(changes: unknown): void {
    const checked = this.#checkChanges(changes);
    this.#current = this.#transactionRunner.runInTransaction(() => {
      for (const key of APP_CONFIG_KEYS) {
        const value = checked[key];
        if (value === undefined) continue;
        if (value === null) this.#appConfigStore.deleteAppConfigValue(key);
        else
          this.#appConfigStore.upsertAppConfigValue(
            key,
            isSecretSetting(key) ? encrypt(value, this.#encryptionKey, secretContext(key)) : value,
          );
      }
      // Read back inside the transaction: if the result can't be used, nothing is saved.
      return this.#readConfig();
    });
  }

  // What the app sent, checked. Throws a message for the app when it can't be saved.
  #checkChanges(changes: unknown): ConfigChanges {
    if (this.#demo) throw new HttpError(403, "Settings can't be changed in demo mode.");
    const checked = checkChanges(changes);
    // Plaid gives each client id and environment its own secret, and the app never sees the
    // saved one, so it can't tell that it no longer fits.
    if (checked.PLAID_SECRET === undefined && this.#changesPlaidAccount(checked))
      throw badRequest('Enter the Plaid secret too: each client id and environment has its own');
    return checked;
  }

  #changesPlaidAccount(changes: ConfigChanges): boolean {
    const { values, unusable } = this.#readSaved();
    for (const key of APP_CONFIG_KEYS) {
      const value = changes[key];
      if (value === undefined) continue;
      unusable.delete(key);
      if (value === null) delete values[key];
      else values[key] = value;
    }
    const { config: before } = this.#current;
    const { config: after } = this.#mergeConfig({ values, unusable });
    return before.plaidClientId !== after.plaidClientId || before.plaidEnv !== after.plaidEnv;
  }

  #readConfig(): { config: Config; problems: ConfigProblem[] } {
    // Demo mode shows made-up data to anyone with the public passcode: saved keys stay out of it.
    if (this.#demo) return { config: this.#envConfig, problems: [] };
    return this.#mergeConfig(this.#readSaved());
  }

  #readSaved(): SavedConfig {
    const saved: SavedConfig = { values: {}, unusable: new Set() };
    for (const row of this.#appConfigStore.getAppConfigRows()) {
      if (!isAppConfigKey(row.key)) continue;
      const value = this.#readValue(row.key, row.value);
      if (value === null) saved.unusable.add(row.key);
      else saved.values[row.key] = value;
    }
    return saved;
  }

  // The saved values over .env.
  #mergeConfig({ values, unusable: unusableKeys }: SavedConfig): { config: Config; problems: ConfigProblem[] } {
    const unusable = new Map<AppConfigGroup, AppConfigKey[]>();
    for (const key of unusableKeys) {
      const { group } = APP_CONFIG_SETTINGS[key];
      unusable.set(group, [...(unusable.get(group) ?? []), key]);
    }
    const env: Env = { ...this.#env, ...values };
    for (const key of APP_CONFIG_KEYS) {
      const { group } = APP_CONFIG_SETTINGS[key];
      // Without its key or passphrase a group is off (config.ts), whatever .env has.
      if (group !== 'general' && unusable.has(group)) env[key] = undefined;
    }
    return { config: loadConfig(env), problems: [...unusable].map(([group, keys]) => ({ group, keys })) };
  }

  // The saved value as text, or null when it can't be read or no longer passes its check.
  #readValue(key: AppConfigKey, stored: string): string | null {
    let value = stored;
    if (isSecretSetting(key)) {
      try {
        value = decrypt(stored, this.#encryptionKey, secretContext(key));
      } catch {
        return null;
      }
    }
    return configValueProblem(key, value) ? null : value;
  }
}

function checkChanges(changes: unknown): ConfigChanges {
  if (!isObject(changes) || Array.isArray(changes) || !Object.keys(changes).length)
    throw badRequest('No settings to save');
  const checked: ConfigChanges = {};
  for (const [key, value] of Object.entries(changes)) {
    // The name isn't repeated: it could be a key pasted in the wrong place.
    if (!isAppConfigKey(key)) throw badRequest("One of those settings can't be changed in the app");
    if (value === null) {
      checked[key] = null;
      continue;
    }
    if (typeof value !== 'string') throw badRequest(`${key} must be text`);
    const text = value.trim();
    if (!text) throw badRequest(`${key} is empty`);
    const problem = configValueProblem(key, text);
    if (problem) throw badRequest(problem);
    checked[key] = text;
  }
  return checked;
}
