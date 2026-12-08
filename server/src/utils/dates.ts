// Date helpers. Dates are 'YYYY-MM-DD' strings; "today" is taken in the
// owner's time zone so a late-evening sync doesn't land on tomorrow.
import { badRequest } from './http-errors.ts';

export function localParts(
  timeZone: string,
  now = new Date(),
): { date: string; hour: number; minute: number; weekday: string } {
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
    weekday: parts.weekday, // 'Sun', 'Mon', ...
  };
}

export const localToday = (timeZone: string, now?: Date): string => localParts(timeZone, now).date;

const toUTC = (date: string): number => {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUTC = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export const addDays = (date: string, n: number): string => fromUTC(toUTC(date) + n * 86400000);
export const daysBetween = (a: string, b: string): number => Math.round((toUTC(b) - toUTC(a)) / 86400000);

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

// ---- Months ('YYYY-MM') ---------------------------------------------------------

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

export function currentMonth(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// The month's last day, 'YYYY-MM-DD'.
export const lastDayOfMonth = (month: string): string => `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;

// The month a date falls in.
export const monthOf = (date: string): string => date.slice(0, 7);

// Whole months from one month to another (negative if `to` is earlier).
export function monthsBetween(fromMonth: string, toMonth: string): number {
  const [y1, m1] = fromMonth.split('-').map(Number);
  const [y2, m2] = toMonth.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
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
