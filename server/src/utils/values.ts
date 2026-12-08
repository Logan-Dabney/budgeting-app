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

/** Whether `value` is set and has `key` as its own property (not one it inherits). */
export const hasOwnKey = (value: unknown, key: string): boolean =>
  Boolean(value) && Object.prototype.hasOwnProperty.call(value, key);
