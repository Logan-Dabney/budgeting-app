// The settings that can be saved in the app (issue #103), named as in server/.env. Anything not
// listed here can only be set in .env: ENCRYPTION_KEY and APP_PASSCODE (they protect the rest),
// where the server runs and who may reach it, demo mode, the backup folder and the push keys.

/** Settings that only work together. When one of a group can't be used, the whole group is off. */
export const APP_CONFIG_GROUPS = ['plaid', 'ask', 'home', 'backups', 'general'] as const;
export type AppConfigGroup = (typeof APP_CONFIG_GROUPS)[number];

type AppConfigSetting = {
  group: AppConfigGroup;
  /** Encrypted in the database, and never sent to the app whole. */
  secret?: true;
  /** Holds no key and costs nothing when wrong, so saving it doesn't ask for the passcode. */
  noPasscode?: true;
};

export const APP_CONFIG_SETTINGS = {
  PLAID_CLIENT_ID: { group: 'plaid', secret: true },
  PLAID_SECRET: { group: 'plaid', secret: true },
  PLAID_ENV: { group: 'plaid' },
  PLAID_REDIRECT_URI: { group: 'plaid' },
  ANTHROPIC_API_KEY: { group: 'ask', secret: true },
  ANTHROPIC_MODEL: { group: 'ask' },
  ASK_LIMIT_PER_HOUR: { group: 'ask' },
  ASK_LIMIT_PER_DAY: { group: 'ask' },
  RENTCAST_API_KEY: { group: 'home', secret: true },
  RENTCAST_MONTHLY_LIMIT: { group: 'home' },
  BACKUP_PASSPHRASE: { group: 'backups', secret: true },
  BACKUP_HOUR: { group: 'backups', noPasscode: true },
  BACKUP_KEEP_DAILY: { group: 'backups' },
  BACKUP_KEEP_MONTHLY: { group: 'backups' },
  AUTO_SYNC_HOURS: { group: 'general', noPasscode: true },
  TIMEZONE: { group: 'general', noPasscode: true },
  VAPID_SUBJECT: { group: 'general', noPasscode: true },
} as const satisfies Record<string, AppConfigSetting>;

export type AppConfigKey = keyof typeof APP_CONFIG_SETTINGS;
export const APP_CONFIG_KEYS = Object.keys(APP_CONFIG_SETTINGS) as AppConfigKey[];

export const isAppConfigKey = (key: string): key is AppConfigKey => Object.hasOwn(APP_CONFIG_SETTINGS, key);
export const isSecretSetting = (key: AppConfigKey): boolean => 'secret' in APP_CONFIG_SETTINGS[key];
export const settingNeedsPasscode = (key: AppConfigKey): boolean => !('noPasscode' in APP_CONFIG_SETTINGS[key]);
