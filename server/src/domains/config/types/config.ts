// What ConfigService takes and returns. Types only.
import type { AppConfigGroup, AppConfigKey } from '../../../config/app-config.ts';

/** New values by setting name, as text; null removes the saved one, so .env's applies again. */
export type ConfigChanges = Partial<Record<AppConfigKey, string | null>>;

/** Saved settings that can't be used, by group. Until they are entered again the group is off. */
export type ConfigProblem = { group: AppConfigGroup; keys: AppConfigKey[] };

/** The settings saved in the app: the values that can be used, and the names of those that can't. */
export type SavedConfig = { values: Partial<Record<AppConfigKey, string>>; unusable: Set<AppConfigKey> };
