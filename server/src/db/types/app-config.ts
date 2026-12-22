// Row types of the app_config table.

/** One saved setting. `value` is encrypted when the setting is a secret. */
export type AppConfigRow = { key: string; value: string; updated_at: string };
