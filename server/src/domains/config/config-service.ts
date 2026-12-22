// The service settings in effect (issue #103): values saved in the app win over server/.env,
// which wins over the built-in defaults. This service is the only reader and writer of the
// app_config table.
//
// A saved value that can't be used (ENCRYPTION_KEY changed, say) never falls back to .env: an
// older key, passphrase or spending limit there would take over without a word. Its whole group
// is off until it is entered again. The general settings hold nothing that could do harm, so
// those do fall back.
import { APP_CONFIG_KEYS, APP_CONFIG_SETTINGS, isAppConfigKey, isSecretSetting } from '../../config/app-config.ts';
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
import type { ConfigChanges, ConfigProblem } from './types/config.ts';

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

export class ConfigService implements IConfigService {
  #appConfigStore: IAppConfigStore;
  #transactionRunner: ITransactionRunner;
  #readonlyLinkStore: IReadonlyLinkStore;
  #env: Env;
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
    const fromEnv = loadConfig(env);
    this.#encryptionKey = fromEnv.encryptionKey;
    this.#demo = fromEnv.demo;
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

  saveConfigValues(changes: unknown): void {
    if (this.#demo) throw new HttpError(403, "Settings can't be changed in demo mode.");
    const checked = checkChanges(changes);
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

  #readConfig(): { config: Config; problems: ConfigProblem[] } {
    // Demo mode shows made-up data to anyone with the public passcode: saved keys stay out of it.
    if (this.#demo) return { config: loadConfig(this.#env), problems: [] };
    const saved: Partial<Record<AppConfigKey, string>> = {};
    const unusable = new Map<AppConfigGroup, AppConfigKey[]>();
    for (const row of this.#appConfigStore.getAppConfigRows()) {
      if (!isAppConfigKey(row.key)) continue;
      const value = this.#readValue(row.key, row.value);
      if (value !== null) {
        saved[row.key] = value;
        continue;
      }
      const { group } = APP_CONFIG_SETTINGS[row.key];
      unusable.set(group, [...(unusable.get(group) ?? []), row.key]);
    }
    const env: Env = { ...this.#env, ...saved };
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
