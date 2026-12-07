// Checks for values whose type isn't known yet: a caught error, parsed JSON, an outside
// service's answer. Read them as `unknown` and narrow them with these.

/** An object (not null) whose fields are not checked yet. */
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** A finite number, or null for anything else (NaN, Infinity, a string, missing). */
export const finiteOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
