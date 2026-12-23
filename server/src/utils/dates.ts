// Date helpers. Dates are 'YYYY-MM-DD' strings. None of these reads the clock: what day or time
// it is comes from the date service (domains/dates/date-service.ts), in the owner's time zone, so
// a late-evening sync doesn't land on tomorrow.
import { badRequest } from './http-errors.ts';
import type { ImportDateOrder } from '../../../shared/types/imports.ts';

/** A moment as a clock on the wall shows it. weekday is 'Sun', 'Mon', ... */
export type LocalParts = { date: string; hour: number; minute: number; weekday: string };

export function localParts(timeZone: string, now: Date): LocalParts {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: parts.weekday,
  };
}

export const localToday = (timeZone: string, now: Date): string => localParts(timeZone, now).date;

/** Whether `name` is a time zone this server knows by name (America/Denver), not an offset (+05:00). */
export function isTimeZone(name: string): boolean {
  if (!/^[A-Za-z]/.test(name)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

// Today in UTC, which can already be tomorrow in the evening in the Americas.
export const utcToday = (now: Date): string => now.toISOString().slice(0, 10);

// A time as SQLite's datetime('now') writes it, "2026-12-11 01:30:00" in UTC, so the two sort
// and compare as text.
export const sqliteUtcTime = (date: Date): string => date.toISOString().slice(0, 19).replace('T', ' ');

/** The moment a time SQLite wrote ('YYYY-MM-DD HH:MM:SS', UTC) stands for. */
export const fromSqliteUtcTime = (time: string): Date => new Date(`${time.replace(' ', 'T')}Z`);

const toUTC = (date: string): number => {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUTC = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export const addDays = (date: string, n: number): string => fromUTC(toUTC(date) + n * 86400000);
/** The start of a UTC day in seconds since 1970, as SimpleFIN takes dates. */
export const utcDayStart = (date: string): number => toUTC(date) / 1000;

/**
 * The day a bank's time (seconds since 1970) falls on. Exactly midnight or noon UTC is how a bank
 * writes a day with no time, so it is that UTC day; any other is a real time, and the day is the
 * one it was in `timeZone`.
 */
export function dayOfBankTime(seconds: number, timeZone: string): string {
  const time = new Date(seconds * 1000);
  return seconds % 43200 === 0 ? utcToday(time) : localToday(timeZone, time);
}
export const daysBetween = (a: string, b: string): number => Math.round((toUTC(b) - toUTC(a)) / 86400000);

export const isWeekend = (date: string): boolean => [0, 6].includes(new Date(toUTC(date)).getUTCDay());

// Same day of month, `n` months later, clamped to the month's last day.
export function addMonths(date: string, n: number, dayOfMonth?: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(dayOfMonth ?? d, last));
  return fromUTC(target.getTime());
}

// Monday of the week containing `date` (weeks run Monday to Sunday).
export function weekStart(date: string): string {
  const dow = new Date(toUTC(date)).getUTCDay(); // 0 = Sunday
  return addDays(date, dow === 0 ? -6 : 1 - dow);
}

// A real calendar date written YYYY-MM-DD (not 2026-02-30).
export function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return fromUTC(toUTC(value)) === value;
}

// A time written the way SQLite's CURRENT_TIMESTAMP writes it: 'YYYY-MM-DD HH:MM:SS' (UTC).
export const isSqliteTime = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value);

// A string shaped like YYYY-MM-DD as it is, else null. Only the shape is checked
// (2026-02-30 passes); isDate also checks that the day exists.
export const dateShapedOrNull = (value: unknown): string | null =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;

// A date as a bank file writes it, in the given order, as YYYY-MM-DD; null if it isn't a
// real date. Separators may be / - or . and a two-digit year is in 2000-2069 or 1970-1999.
// A time after the date (2026-01-31T10:00 or 1/31/2026 10:00) is ignored.
export function parseDateInOrder(text: string, order: ImportDateOrder): string | null {
  const m = /^\s*(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})(?:[ T].*)?$/.exec(text);
  if (!m) return null;
  const [a, b, c] = [m[1], m[2], m[3]];
  const [y, mo, d] = order === 'ymd' ? [a, b, c] : order === 'mdy' ? [c, a, b] : [c, b, a];
  if (y.length !== 4 && y.length !== 2) return null;
  const year = y.length === 2 ? (Number(y) < 70 ? 2000 : 1900) + Number(y) : Number(y);
  const date = `${year}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return isDate(date) ? date : null;
}

// ---- Months ('YYYY-MM') ---------------------------------------------------------

// A real month written YYYY-MM (not 2026-13).
export const isMonth = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

// First and last day of a month. Throws a 400 for anything that isn't YYYY-MM.
export function monthBounds(month: string): { from: string; to: string } {
  if (!/^\d{4}-\d{2}$/.test(month)) throw badRequest('month must look like YYYY-MM');
  return { from: `${month}-01`, to: `${month}-${String(daysInMonth(month)).padStart(2, '0')}` };
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

// The month's number, 1 to 12.
export const monthNumber = (month: string): number => Number(month.slice(5, 7));

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// The month's last day, 'YYYY-MM-DD'.
export const lastDayOfMonth = (month: string): string => `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;

// The month a date falls in.
export const monthOf = (date: string): string => date.slice(0, 7);

// The year a date or month falls in.
export const yearOf = (date: string): number => Number(date.slice(0, 4));

// Whole months from one month to another (negative if `to` is earlier).
export function monthsBetween(fromMonth: string, toMonth: string): number {
  const [y1, m1] = fromMonth.split('-').map(Number);
  const [y2, m2] = toMonth.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}

// Months from `today` to `date` at the average month length (30.4375 days), rounded and at
// least 1; null without a date. Unlike monthsBetween, it counts days, not calendar months.
export function approxMonthsUntil(today: string, date: string | null): number | null {
  if (!date) return null;
  return Math.max(1, Math.round(daysBetween(today, date) / 30.4375));
}

// 'December' for '2026-12', the same on any server time zone.
export function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
}

// 'Dec 5' for a 'YYYY-MM-DD' date, the same on any server time zone.
export function shortDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

// 'Dec 5, 2026' for a 'YYYY-MM-DD' date, the same on any server time zone.
export function shortDateWithYear(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** A wait in seconds as words, rounded up: "1 minute", "5 minutes", "1 hour". */
export function waitText(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.ceil(minutes / 60);
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}
