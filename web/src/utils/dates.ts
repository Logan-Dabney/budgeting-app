// Date and month helpers. Dates are 'YYYY-MM-DD' and months 'YYYY-MM'
// strings, read as local calendar dates (never shifted by time zone).
import { store } from './storage.ts';

// "Today" in the server's time zone (TIMEZONE), so the app and the server
// agree on which month it is, even with the phone in another zone. The zone
// comes from /api/info and is kept for next time; until then, the phone's.
const TZ_KEY = 'budget.timezone';
export function setServerTimeZone(zone: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    store.set(TZ_KEY, zone);
  } catch {
    /* not a zone this browser knows */
  }
}
export function localToday(now: Date = new Date()): string {
  const timeZone = store.get(TZ_KEY) || undefined;
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
      now,
    );
  } catch {
    return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  }
}
export function thisMonth(now?: Date): string {
  return localToday(now).slice(0, 7);
}
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}
// The month's name alone: 'October'.
export function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long' });
}
// The month's name cut short: 'Oct'.
export function shortMonthName(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short' });
}
// The newest year with a month that is over: last year in January, this year after that.
export function latestReviewYear(now?: Date): number {
  return Number(shiftMonth(thisMonth(now), -1).slice(0, 4));
}
export function dayLabel(date: string, { withYear = false }: { withYear?: boolean } = {}): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  });
}

// First and last day of a month.
export function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

const asDate = (date: string): Date => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d);
};

// The day `delta` days after this one (before it, for a negative delta): '2026-12-04', -1 → '2026-12-03'.
export function shiftDay(date: string, delta: number): string {
  const d = asDate(date);
  d.setDate(d.getDate() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// How many days from one day to another; negative when `to` is before `from`.
export const daysBetween = (from: string, to: string): number =>
  Math.round((asDate(to).getTime() - asDate(from).getTime()) / 86400000);

// How long ago a day was, for something that is waiting: 'today', 'yesterday', '33 days ago'.
export function daysAgo(date: string, today: string = localToday()): string {
  const days = daysBetween(date, today);
  if (days <= 0) return 'today';
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

// 'Dec 5'
export const shortDate = (date: string): string =>
  asDate(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

// 'Dec 5', or 'Dec 5, 2027' when it isn't this year.
export function shortDateWithYear(date: string): string {
  const sameYear = Number(date.slice(0, 4)) === new Date().getFullYear();
  return asDate(date).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

// 'Dec 5, 2026', or null for no date.
export function longDate(date: string | null | undefined): string | null {
  if (!date) return null;
  const [y, m, dd] = date.split('-').map(Number);
  return new Date(y, m - 1, dd).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// 'Dec 5' for a server timestamp like '2026-12-05 03:00:00' (UTC).
export const shortDateFromTimestamp = (timestamp: string): string =>
  new Date(`${timestamp.replace(' ', 'T')}Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

// An ISO time, or a server timestamp like '2026-12-05 03:00:00' (UTC).
const readTime = (value: string): Date =>
  new Date(/^\d{4}-\d{2}-\d{2} /.test(value) ? `${value.replace(' ', 'T')}Z` : value);

/** "today", "yesterday" or "Dec 3", for the same times as dayAndTime. */
export function relativeDay(value: string, now: Date = new Date()): string {
  const d = readTime(value);
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// "today, 2:25 PM", "yesterday, 9:05 AM" or "Dec 3, 2:25 PM", for an ISO time or a server
// timestamp like '2026-12-05 03:00:00' (UTC).
export function dayAndTime(value: string, now: Date = new Date()): string {
  const time = readTime(value).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${relativeDay(value, now)}, ${time}`;
}

/** An hour of the day (0 to 23) as '3 AM'. */
export const hourText = (h: number): string =>
  h === 0 ? '12 AM' : h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`;
