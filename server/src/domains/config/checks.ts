// What each setting saved in the app must look like. The parsers in config/ read .env, where a
// number out of range is moved into it; here it is refused instead, so what is saved is what is
// used. A message names the setting and says what fits, never what was typed.
import type { AppConfigKey } from '../../config/app-config.ts';
import {
  BACKUP_LIMITS,
  DEFAULT_ASK_LIMITS,
  MAX_AUTO_SYNC_HOURS,
  MAX_RENTCAST_MONTHLY_LIMIT,
  MIN_AUTO_SYNC_HOURS,
  MIN_BACKUP_PASSPHRASE_LENGTH,
  PLAID_ENVIRONMENTS,
} from '../../config/constants.ts';
import { isTimeZone } from '../../utils/dates.ts';
import { isPlainNumber } from '../../utils/values.ts';

/** Whether the text (already trimmed) fits, and what does fit, to end "X must be ...". */
type Check = { fits: (text: string) => boolean; must: string };

const MAX_LENGTH = 200;

const wholeNumber = (min: number, max: number): Check => ({
  fits: (text) => /^\d+$/.test(text) && Number(text) >= min && Number(text) <= max,
  must: `a whole number from ${min} to ${max}`,
});
// Keys go in request headers. A line break or an accent there makes fetch fail with an error
// that repeats the key.
const API_KEY: Check = {
  fits: (text) => /^[\x21-\x7e]+$/.test(text),
  must: 'plain letters, digits and symbols, with no spaces',
};
const isUrl = (text: string, allowed: (url: URL) => boolean): boolean => URL.canParse(text) && allowed(new URL(text));

const CHECKS: Record<AppConfigKey, Check> = {
  PLAID_CLIENT_ID: API_KEY,
  PLAID_SECRET: API_KEY,
  PLAID_ENV: {
    fits: (text) => (PLAID_ENVIRONMENTS as readonly string[]).includes(text),
    must: PLAID_ENVIRONMENTS.map((env) => `"${env}"`).join(' or '),
  },
  PLAID_REDIRECT_URI: {
    fits: (text) => isUrl(text, (url) => url.protocol === 'https:' && !url.username && !url.password),
    must: 'an https:// address',
  },
  ANTHROPIC_API_KEY: API_KEY,
  ANTHROPIC_MODEL: { fits: (text) => /^[\w.:@/-]+$/.test(text), must: 'a model name like claude-opus-5-5' },
  // The app can't raise these past the built-in limits or take them away: each question costs
  // money, and .env is the place to allow more.
  ASK_LIMIT_PER_HOUR: wholeNumber(1, DEFAULT_ASK_LIMITS.perHour),
  ASK_LIMIT_PER_DAY: wholeNumber(1, DEFAULT_ASK_LIMITS.perDay),
  RENTCAST_API_KEY: API_KEY,
  RENTCAST_MONTHLY_LIMIT: wholeNumber(0, MAX_RENTCAST_MONTHLY_LIMIT),
  BACKUP_PASSPHRASE: {
    // Typed again on another computer to restore, so nothing that keyboards write differently.
    fits: (text) => text.length >= MIN_BACKUP_PASSPHRASE_LENGTH && /^[\x20-\x7e]+$/.test(text),
    must: `at least ${MIN_BACKUP_PASSPHRASE_LENGTH} plain letters, digits, symbols or spaces`,
  },
  BACKUP_HOUR: wholeNumber(BACKUP_LIMITS.hour.min, BACKUP_LIMITS.hour.max),
  BACKUP_KEEP_DAILY: wholeNumber(BACKUP_LIMITS.keepDaily.min, BACKUP_LIMITS.keepDaily.max),
  BACKUP_KEEP_MONTHLY: wholeNumber(BACKUP_LIMITS.keepMonthly.min, BACKUP_LIMITS.keepMonthly.max),
  AUTO_SYNC_HOURS: {
    fits: (text) => {
      const hours = Number(text);
      return isPlainNumber(text) && (hours === 0 || (hours >= MIN_AUTO_SYNC_HOURS && hours <= MAX_AUTO_SYNC_HOURS));
    },
    must: `0 (off) or a number of hours from ${MIN_AUTO_SYNC_HOURS} to ${MAX_AUTO_SYNC_HOURS}`,
  },
  TIMEZONE: { fits: isTimeZone, must: 'a time zone name like America/Denver' },
  VAPID_SUBJECT: {
    fits: (text) => /^mailto:[^\s@]+@[^\s@]+$/.test(text) || isUrl(text, (url) => url.protocol === 'https:'),
    must: 'a mailto: or https: address',
  },
};

/** Why `text` can't be this setting's value, or null when it can. */
export function configValueProblem(key: AppConfigKey, text: string): string | null {
  if (text.length > MAX_LENGTH) return `${key} is too long`;
  return CHECKS[key].fits(text) ? null : `${key} must be ${CHECKS[key].must}`;
}
