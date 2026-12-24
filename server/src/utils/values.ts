// Checks for values whose type isn't known yet: a caught error, parsed JSON, an outside
// service's answer. Read them as `unknown` and narrow them with these.

/** An object (not null) whose fields are not checked yet. */
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** A finite number, or null for anything else (NaN, Infinity, a string, missing). */
export const finiteOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The string with its ends trimmed, or null for a blank string or anything that isn't a string. */
export const trimmedOrNull = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * A form or JSON value as a number: null for '', null and undefined, else `Number(v)`, which
 * may be NaN ('abc') for the caller to check.
 */
export const toNumberOrNull = (v: unknown): number | null => (v === '' || v == null ? null : Number(v));

/**
 * Whether `v` is a number, or a string that writes one plainly ('12', '12.50', '.5', '-3').
 * False for what `Number` would also read ('0x10', '1e3', ' ', true), so a typo isn't taken as one.
 */
export const isPlainNumber = (v: unknown): boolean =>
  typeof v === 'number' || (typeof v === 'string' && /^-?(\d+\.?\d*|\.\d+)$/.test(v.trim()));

/**
 * Whether the text is a whole https:// address with no spaces and no sign-in in it. URL alone would
 * also take 'https:example.com' and addresses with line breaks inside.
 */
export function isHttpsUrl(text: string): boolean {
  if (!/^https:\/\/[\x21-\x7e]+$/i.test(text) || !URL.canParse(text)) return false;
  const url = new URL(text);
  return !url.username && !url.password;
}

/** Whether `value` is set and has `key` as its own property (not one it inherits). */
export const hasOwnKey = (value: unknown, key: string): boolean =>
  Boolean(value) && Object.prototype.hasOwnProperty.call(value, key);

const wordsOf = (text: string): string[] =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * Text's words in order, for telling whether two names are the same whatever their case, accents,
 * punctuation or emoji: "🍲 Dining-out" and "Dining Out" are both "dining out". '' with no words.
 */
export const wordKey = (text: string): string => wordsOf(text).join(' ');

/** Whether every word of `words` is a whole word of `text`, in any order and case, with or
 * without accents: Sam is in "From Sam", not in "Sam's Club". */
export function hasAllWords(text: string, words: string): boolean {
  const found = new Set(wordsOf(text));
  const wanted = wordsOf(words);
  return wanted.length > 0 && wanted.every((w) => found.has(w));
}

/**
 * Text from an outside service made safe to store and show: on one line, without control or
 * invisible characters, cut to `max`. null when nothing is left, or it isn't text.
 */
export const plainText = (v: unknown, max: number): string | null =>
  typeof v === 'string'
    ? trimmedOrNull(
        v
          .replace(/\s+/g, ' ')
          .replace(/[\p{Cc}\p{Cf}]/gu, '')
          .slice(0, max),
      )
    : null;
