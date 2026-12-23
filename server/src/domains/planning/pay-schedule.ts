// Works out which pay schedule a payee's deposits follow (weekly, every 2 weeks, monthly or twice a
// month) and lists its paydays. A payday on a weekend or a holiday can come up to 3 days early.
import { addDays, addMonths, daysBetween, daysInMonth, isWeekend, monthOf, shiftMonth } from '../../utils/dates.ts';
import { median } from '../../utils/numbers.ts';
import type { Deposit, PayMatch, PaySchedule } from './types/pay-schedule.ts';

// How early a payday can come: the Friday before a Monday holiday.
const MAX_DAYS_EARLY = 3;
// The deposits looked at, the newest ones, and how few are too few to tell.
const DEPOSITS_USED = 8;
const MIN_DEPOSITS = 4;
// With this many, one may be missing or extra.
const MIN_DEPOSITS_FOR_A_MISS = 6;
// Of the last 6 amounts, two thirds must be this near the typical one: a bonus or a raise is fine.
const AMOUNT_TOLERANCE = 0.25;
// Twice a month means days this far apart.
const MONTH_DAYS_APART = { min: 10, max: 20 };

type Payday = { due: string; date: string };

/** The date a payday due that day is paid: the Friday before, when weekend paydays come early. */
function paidOn(due: string, weekendEarly: boolean): string {
  let date = due;
  while (weekendEarly && isWeekend(date)) date = addDays(date, -1);
  return date;
}

/** The paydays due between two days (inclusive), in order. */
function getDueDates(schedule: PaySchedule, from: string, to: string): Payday[] {
  const due: string[] = [];
  if (schedule.every_days !== null) {
    const steps = Math.ceil(daysBetween(schedule.anchor, from) / schedule.every_days);
    for (let d = addDays(schedule.anchor, steps * schedule.every_days); d <= to; d = addDays(d, schedule.every_days))
      due.push(d);
  } else {
    for (let month = monthOf(from); month <= monthOf(to); month = shiftMonth(month, 1)) {
      // A day the month doesn't have is its last day, so 31 is always the last day.
      for (const day of schedule.month_days) {
        const d = addMonths(`${month}-01`, 0, day);
        if (d >= from && d <= to) due.push(d);
      }
    }
  }
  return due.map((d) => ({ due: d, date: paidOn(d, schedule.weekend_early) }));
}

/** The dates pay is expected between two days (inclusive). */
export function getPaydaysBetween(schedule: PaySchedule, from: string, to: string): string[] {
  return getDueDates(schedule, from, addDays(to, MAX_DAYS_EARLY))
    .map((p) => p.date)
    .filter((d) => d >= from && d <= to);
}

/** The payday after a deposit, which may itself have come a few days early. */
export function getPaydayAfter(schedule: PaySchedule, deposited: string): string {
  // Every schedule has a payday within 31 days; the rest is what an early one can add.
  return getDueDates(schedule, addDays(deposited, MAX_DAYS_EARLY + 1), addDays(deposited, 40))[0].date;
}

/**
 * How well a schedule explains the deposits: how many don't fit, and how many days early the rest
 * came, as they are (`off`) and against a Friday for weekend paydays (`offEarly`).
 */
function scoreSchedule(schedule: PaySchedule, dates: string[]): { misses: number; off: number; offEarly: number } {
  const last = dates[dates.length - 1];
  const open = getDueDates(schedule, dates[0], addDays(last, MAX_DAYS_EARLY)).map((p) => p.due);
  let off = 0;
  let offEarly = 0;
  const unmatched: string[] = [];
  for (const date of dates) {
    const i = open.findIndex((due) => due >= date && daysBetween(date, due) <= MAX_DAYS_EARLY);
    if (i === -1) {
      unmatched.push(date);
      continue;
    }
    const [due] = open.splice(i, 1);
    off += daysBetween(date, due);
    offEarly += Math.abs(daysBetween(date, paidOn(due, true)));
  }
  // A deposit a few days late misses its payday, once: not as an extra deposit and a skipped payday.
  for (const date of unmatched) {
    const i = open.findIndex((due) => due < date && daysBetween(due, date) <= MAX_DAYS_EARLY);
    if (i !== -1) open.splice(i, 1);
  }
  return { misses: unmatched.length + open.length, off, offEarly };
}

function getCandidates(dates: string[]): PaySchedule[] {
  const last = dates[dates.length - 1];
  const candidates: PaySchedule[] = [];
  for (const everyDays of [7, 14]) {
    for (let early = 0; early <= MAX_DAYS_EARLY; early++)
      candidates.push({ every_days: everyDays, anchor: addDays(last, early), month_days: [], weekend_early: false });
  }
  // Only days of the month a deposit came on, or a few days before.
  const days = new Set<number>();
  for (const date of dates) {
    for (let early = 0; early <= MAX_DAYS_EARLY; early++) {
      const due = addDays(date, early);
      days.add(Number(due.slice(8)));
      if (Number(due.slice(8)) === daysInMonth(monthOf(due))) days.add(31);
    }
  }
  const sorted = [...days].sort((a, b) => a - b);
  for (const a of sorted) {
    candidates.push({ every_days: null, anchor: last, month_days: [a], weekend_early: false });
    for (const b of sorted) {
      if (b - a >= MONTH_DAYS_APART.min && b - a <= MONTH_DAYS_APART.max)
        candidates.push({ every_days: null, anchor: last, month_days: [a, b], weekend_early: false });
    }
  }
  return candidates;
}

/**
 * The pay schedule these deposits follow, and what the next paycheck is at least likely to be: the
 * lower of the last two, or the middle of the last three if that is less. So a bonus or a first raised
 * paycheck doesn't count yet, and a smaller one does at once. Null when no schedule
 * fits or the amounts have nothing in common.
 * @param deposits one per day, oldest first
 */
export function findPaySchedule(deposits: Deposit[]): PayMatch | null {
  const recent = deposits.slice(-DEPOSITS_USED);
  if (recent.length < MIN_DEPOSITS) return null;
  const amounts = recent.slice(-6).map((d) => d.amount);
  const typical = median(amounts);
  const near = amounts.filter((a) => Math.abs(a - typical) <= typical * AMOUNT_TOLERANCE).length;
  if (near < Math.ceil((amounts.length * 2) / 3)) return null;

  const dates = recent.map((d) => d.date);
  const last = dates[dates.length - 1];
  const allowed = recent.length >= MIN_DEPOSITS_FOR_A_MISS ? 1 : 0;
  let best: { schedule: PaySchedule; cost: number; next: string } | null = null;
  for (const candidate of getCandidates(dates)) {
    const { misses, off, offEarly } = scoreSchedule(candidate, dates);
    if (misses > allowed) continue;
    // Weekend paydays come early only when they have so far; otherwise the later date is the safe one.
    const schedule = { ...candidate, weekend_early: offEarly < off };
    // One miss is worse than one early payday, but better than nearly all of them being early.
    const cost = misses * (MAX_DAYS_EARLY + 1) + Math.min(off, offEarly);
    if (best && cost > best.cost) continue;
    const next = getPaydayAfter(schedule, last);
    // Two that fit as well: the one whose next payday is later, so money isn't counted too soon.
    if (!best || cost < best.cost || next > best.next) best = { schedule, cost, next };
  }
  if (!best) return null;
  const paid = recent.map((d) => d.amount);
  return {
    schedule: best.schedule,
    amount: Math.min(median(paid.slice(-3)), ...paid.slice(-2)),
    variable: amounts.some((a) => Math.abs(a - typical) > typical * 0.01),
  };
}
