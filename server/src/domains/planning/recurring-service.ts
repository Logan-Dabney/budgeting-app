// Finds bills, subscriptions and paychecks by looking for charges from the
// same merchant that repeat on a regular schedule.
import { addDays, addMonths, daysBetween } from '../../utils/dates.ts';
import { round2 } from '../../utils/money.ts';
import type { IReadonlyRecurringReport } from '../../db/interfaces/recurring-report.ts';
import type { IReadonlyRecurringService } from './interfaces/recurring-service.ts';
import type { Recurring, RecurringItem, RecurringSummary } from './types/recurring.ts';

const CADENCES = [
  { id: 'weekly', label: 'Weekly', min: 6, max: 8, days: 7 },
  { id: 'biweekly', label: 'Every 2 weeks', min: 13, max: 15, days: 14 },
  { id: 'semimonthly', label: 'Twice a month', min: 13, max: 17, days: 15.2 },
  { id: 'monthly', label: 'Monthly', min: 26, max: 35, days: 30.4 },
  { id: 'quarterly', label: 'Every 3 months', min: 84, max: 97, days: 91 },
  { id: 'yearly', label: 'Yearly', min: 350, max: 380, days: 365 },
];

// Categories whose bills change a little every month (power, water...).
const VARIABLE_CATEGORIES = new Set(['Utilities']);

export function merchantKey(t) {
  return (t.merchant_name || t.name || '')
    .toLowerCase()
    .replace(/[#*]/g, ' ')
    .replace(/\d+/g, ' ')
    .replace(/[^a-z&' ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** A cadence; twice-a-month ones also name their days of the month. */
type Cadence = (typeof CADENCES)[number] & { monthDays?: number[] };

function pickCadence(intervals, dates): Cadence | null {
  const m = median(intervals);
  // Twice a month shows up as alternating ~14/16 day gaps on fixed days of the month.
  const days = new Set<number>(dates.slice(-6).map((d) => Number(d.slice(8))));
  if (m >= 13 && m <= 17 && days.size === 2 && dates.length >= 4) {
    const [a, b] = [...days].sort((x, y) => x - y);
    if (b - a >= 10 && b - a <= 20) return { ...CADENCES[2], monthDays: [a, b] };
  }
  const cadence = CADENCES.find((c) => c.id !== 'semimonthly' && m >= c.min && m <= c.max);
  if (!cadence) return null;
  // Most gaps must fit the cadence (a skipped month is allowed).
  const fits = intervals.filter((i) => i >= cadence.min && i <= cadence.max).length;
  return fits / intervals.length >= 0.7 ? cadence : null;
}

function nextDate(cadence, last, today) {
  let next;
  if (cadence.id === 'semimonthly') {
    // The first listed day of the month after `last`.
    for (let i = 1; i <= 31 && !next; i++) {
      const d = addDays(last, i);
      if (cadence.monthDays.includes(Number(d.slice(8)))) next = d;
    }
  } else if (cadence.id === 'monthly' || cadence.id === 'quarterly' || cadence.id === 'yearly') {
    const months = { monthly: 1, quarterly: 3, yearly: 12 }[cadence.id];
    next = addMonths(last, months);
  } else {
    next = addDays(last, cadence.days);
  }
  return { next, overdue: next < today };
}

/**
 * @param txns transactions with date, amount, name, merchant_name, category, category_kind
 * @param today 'YYYY-MM-DD'
 * @returns { bills: [...], income: [...] }
 */
export function detectRecurring(txns, today): Recurring {
  const groups = new Map();
  for (const t of txns) {
    if (t.category_kind === 'transfer' || t.pending) continue;
    const isIncome = t.amount < 0;
    const key = `${isIncome ? 'in' : 'out'}:${merchantKey(t)}`;
    if (!merchantKey(t)) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }

  const bills = [];
  const income = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    // Several charges on one day count once.
    const byDate = [];
    for (const t of list) {
      const prev = byDate[byDate.length - 1];
      if (prev && prev.date === t.date) prev.amount += t.amount;
      else byDate.push({ ...t });
    }
    const minCount = byDate.length >= 2 && daysBetween(byDate[0].date, byDate[byDate.length - 1].date) >= 350 ? 2 : 3;
    if (byDate.length < minCount) continue;

    const dates = byDate.map((t) => t.date);
    const intervals = dates.slice(1).map((d, i) => daysBetween(dates[i], d));
    const cadence = pickCadence(intervals, dates);
    if (!cadence) continue;

    const isIncome = key.startsWith('in:');
    const variableCategory = VARIABLE_CATEGORIES.has(byDate[byDate.length - 1].category);
    const recent = byDate.slice(-6);
    let priceChange = null;
    let variable = false;
    if (isIncome || variableCategory) {
      // Paychecks and utilities wobble a bit around a typical amount.
      const typical = median(recent.map((t) => Math.abs(t.amount)));
      const tolerance = isIncome ? 0.1 : 0.35;
      if (!recent.every((t) => Math.abs(Math.abs(t.amount) - typical) <= typical * tolerance + 0.01)) continue;
      variable = variableCategory && new Set(recent.map((t) => Math.abs(t.amount).toFixed(2))).size > 1;
    } else {
      // Subscriptions charge the exact same amount each time. One step up or
      // down (a price change) is fine; anything else is just a store you visit often.
      const runs = [];
      for (const t of recent) {
        const amt = Math.abs(t.amount);
        const run = runs[runs.length - 1];
        if (run && Math.abs(run.amount - amt) < 0.01) run.count++;
        else runs.push({ amount: amt, count: 1, date: t.date });
      }
      if (
        runs.length > 2 ||
        (runs.length === 2 && runs[0].count < 2 && recent.length >= 4 && byDate.length > recent.length)
      )
        continue;
      if (runs.length === 2 && runs[0].count === 1 && runs[1].count === 1) continue;
      if (runs.length === 2 && runs[1].amount > runs[0].amount) {
        priceChange = { from: round2(runs[0].amount), to: round2(runs[1].amount), on: runs[1].date };
      }
    }

    const last = byDate[byDate.length - 1];
    // Not seen for well over one cycle: probably cancelled.
    if (daysBetween(last.date, today) > cadence.days * 1.6 + 3) continue;

    const { next, overdue } = nextDate(cadence, last.date, today);
    const lastAmount = Math.abs(last.amount);

    const entry = {
      key,
      name: last.merchant_name || last.name,
      category: last.category,
      cadence: cadence.id,
      cadence_label: cadence.label,
      month_days: cadence.monthDays ?? null,
      amount: round2(lastAmount),
      monthly_cost: round2((lastAmount * 30.4) / cadence.days),
      variable,
      last_date: last.date,
      next_date: next,
      overdue,
      days_until: daysBetween(today, next),
      occurrences: byDate.length,
      account_id: last.account_id,
      price_change: priceChange,
      transaction_ids: list.map((t) => t.transaction_id),
    };
    (isIncome ? income : bills).push(entry);
  }
  bills.sort((a, b) => a.next_date.localeCompare(b.next_date));
  income.sort((a, b) => a.next_date.localeCompare(b.next_date));
  return { bills, income };
}

// Every date a recurring item is expected between `from` and `to` (inclusive).
export function occurrencesBetween(item, from, to) {
  const out = [];
  let d = item.next_date;
  const cadence = CADENCES.find((c) => c.id === item.cadence);
  for (let i = 0; i < 60 && d <= to; i++) {
    if (d >= from) out.push(d);
    d = nextDate({ ...cadence, monthDays: item.month_days }, d, from).next;
  }
  return out;
}

export class RecurringService implements IReadonlyRecurringService {
  #recurringReport: IReadonlyRecurringReport;

  constructor({ recurringReport }: { recurringReport: IReadonlyRecurringReport }) {
    this.#recurringReport = recurringReport;
  }

  getRecurring(today: string): Recurring {
    const txns = this.#recurringReport.getTransactionsSince(addDays(today, -760));
    return detectRecurring(txns, today);
  }

  // Bills and paychecks for the Bills screen, with the monthly cost of the bills.
  getRecurringSummary(today: string): RecurringSummary {
    const { bills, income } = this.getRecurring(today);
    const strip = ({ transaction_ids, ...rest }: RecurringItem) => rest;
    return {
      bills: bills.map(strip),
      income: income.map(strip),
      monthly_total: round2(bills.reduce((s, b) => s + b.monthly_cost, 0)),
    };
  }
}
