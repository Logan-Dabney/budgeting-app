// What ConfigService takes and returns. Types only.
import type { AppConfigGroup, AppConfigKey } from '../../../config/app-config.ts';

/** New values by setting name, as text; null removes the saved one, so .env's applies again. */
export type ConfigChanges = Partial<Record<AppConfigKey, string | null>>;

/** Saved settings that can't be used, by group. Until they are entered again the group is off. */
export type ConfigProblem = { group: AppConfigGroup; keys: AppConfigKey[] };
