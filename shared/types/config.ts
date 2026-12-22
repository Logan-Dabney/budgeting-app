// The service settings that can be changed in the app (Settings > Keys and services). Shared by
// the server and the web app. Types only, no values: import them with `import type`.

/** One setting, named as in server/.env. A secret's value is never here, only what says it is set. */
export type ConfigSetting = {
  key: string;
  /** Settings of one group are used together and saved together. */
  group: 'plaid' | 'ask' | 'home' | 'backups' | 'general';
  secret: boolean;
  /** Saving it needs the passcode, typed in the last 10 minutes. */
  needsPasscode: boolean;
  /** Where the value in use comes from: saved in the app, server/.env, or neither. */
  source: 'app' | 'env' | 'default';
  /** Whether .env has one too, which is what applies when the app's is removed. */
  inEnv: boolean;
  /** Saved in the app but unreadable or no longer accepted: it has to be entered again. */
  unusable: boolean;
  /** The value in use, empty when there is none. Not for secrets or unusable values. */
  value?: string;
  /** The end of an API key, to tell keys apart. Not for the backup passphrase or a short key. */
  last4?: string;
};

// GET /api/config, and the answer to a save.
export type ConfigSettings = {
  /** False in demo mode, where nothing is shown or saved. */
  editable: boolean;
  settings: ConfigSetting[];
};

// PUT /api/config
export type ConfigSave = {
  /** New values by setting name; null removes the app's own, so .env's or the default applies. */
  values: Record<string, string | null>;
  /** Sent after a 403 answer (ConfigSaveRefusal), and good for the next 10 minutes. */
  passcode?: string;
  /** Sent after a 409 answer: yes, change the Plaid account although these banks are linked. */
  confirmBanks?: boolean;
};

/** Why a save has to be sent again with more: 403 without the passcode, 409 to confirm. */
export type ConfigSaveRefusal =
  { error: string; needs: 'passcode' } | { error: string; needs: 'confirmBanks'; banks: string[] };
