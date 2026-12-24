// Finds bills, subscriptions and paychecks by looking for charges from the
// same merchant that repeat on a regular schedule.
import { addDays, addMonths, daysBetween, lastDayOfMonth, monthOf, shiftMonth } from '../../utils/dates.ts';
import { round2, sumMoney } from '../../utils/money.ts';
import { median } from '../../utils/numbers.ts';
import { RECURRING_LOOKBACK_DAYS } from '../../config/constants.ts';
import { findPaySchedule, getPaydayAfter, getPaydaysBetween } from './pay-schedule.ts';
import type { IReadonlyRecurringReport } from '../../db/interfaces/recurring-report.ts';
import type { RecurringCandidate } from '../../db/types/recurring-report.ts';
import type { IReadonlyRecurringService } from './interfaces/recurring-service.ts';
import type { PayMatch } from './types/pay-schedule.ts';
import type { PastBills, Recurring, RecurringItem, RecurringLeft, RecurringSummary } from './types/recurring.ts';

const CADENCES = [
  { id: 'weekly', label: 'Weekly', min: 6, max: 8, days: 7 },
  { id: 'biweekly', label: 'Every 2 weeks', min: 13, max: 15, days: 14 },
  { id: 'semimonthly', label: 'Twice a month', min: 13, max: 17, days: 15.2 },
  { id: 'monthly', label: 'Monthly', min: 26, max: 35, days: 30.4 },
  { id: 'quarterly', label: 'Every 3 months', min: 84, max: 97, days: 91 },
  { id: 'yearly', label: 'Yearly', min: 350, max: 380, days: 365 },
] as const;

// A pending deposit is the paycheck when it's at least this much of the usual one.
const MIN_PENDING_PAY = 0.5;

// Pay under this share of the biggest paycheck (interest, a small rebate) isn't a payday.
const MIN_PAYDAY_SHARE = 0.1;

// How long a card still counts as in use after a charge on it.
const CARD_IN_USE_DAYS = 90;
// A card payment leaves the bank and lands on the card within this many days.
const CARD_PAYMENT_DAYS_APART = 5;

// Categories whose bills change a little every month (power, water...).
const VARIABLE_CATEGORIES = new Set<string | null>(['Utilities']);

export function merchantKey(t: Pick<RecurringCandidate, 'merchant_name' | 'name'>): string {
  return (t.merchant_name || t.name || '')
    .toLowerCase()
    .replace(/[#*]/g, ' ')
    .replace(/\d+/g, ' ')
    .replace(/[^a-z&' ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A cadence; twice-a-month ones also name their days of the month. */
type Cadence = (typeof CADENCES)[number] & { monthDays?: number[] | null };

function pickCadence(intervals: number[], dates: string[]): Cadence | null {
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

function nextDate(cadence: Cadence, last: string, today: string): { next: string; overdue: boolean } {
  let next: string | undefined;
  if (cadence.id === 'semimonthly') {
    // The first listed day of the month after `last`.
    const monthDays = cadence.monthDays ?? [];
    for (let i = 1; i <= 31 && !next; i++) {
      const d = addDays(last, i);
      if (monthDays.includes(Number(d.slice(8)))) next = d;
    }
  } else if (cadence.id === 'monthly' || cadence.id === 'quarterly' || cadence.id === 'yearly') {
    const months = { monthly: 1, quarterly: 3, yearly: 12 }[cadence.id];
    next = addMonths(last, months);
  } else {
    next = addDays(last, cadence.days);
  }
  // Twice-a-month days always have one within 31 days; without them there is no next date.
  if (next === undefined) throw new Error(`No next ${cadence.id} date after ${last}`);
  return { next, overdue: next < today };
}

// Paychecks may wobble 10% around their typical amount, bills 35% (utilities and the like).
function isNearAmount(amount: number, typical: number, isIncome: boolean): boolean {
  const tolerance = isIncome ? 0.1 : 0.35;
  return Math.abs(Math.abs(amount) - typical) <= typical * tolerance + 0.01;
}

type CadenceId = (typeof CADENCES)[number]['id'];
const getCadence = (id: string) => {
  const cadence = CADENCES.find((c) => c.id === id);
  if (!cadence) throw new Error(`Unknown cadence ${id}`);
  return cadence;
};

function payCadence({ schedule }: PayMatch): Cadence {
  const id: CadenceId =
    schedule.every_days === 7
      ? 'weekly'
      : schedule.every_days === 14
        ? 'biweekly'
        : schedule.month_days.length === 2
          ? 'semimonthly'
          : 'monthly';
  return { ...getCadence(id), monthDays: id === 'semimonthly' ? schedule.month_days : null };
}

// Several charges (or deposits) on one day count once. `list` is in date order.
function sumByDay(list: RecurringCandidate[]): RecurringCandidate[] {
  const byDate: RecurringCandidate[] = [];
  for (const t of list) {
    const prev = byDate[byDate.length - 1];
    if (prev && prev.date === t.date) prev.amount += t.amount;
    else byDate.push({ ...t });
  }
  return byDate;
}

// A payee's deposits, or one group for each account when it pays into several on the same days (part
// to checking, part to savings): each part is its own paycheck. One such day can be a move to another bank.
function splitByAccount(key: string, list: RecurringCandidate[]): [string, RecurringCandidate[]][] {
  const accountsOn = new Map<string, Set<string>>();
  for (const t of list) accountsOn.set(t.date, (accountsOn.get(t.date) ?? new Set()).add(t.account_id));
  const splitDays = [...accountsOn.values()].filter((ids) => ids.size > 1).length;
  if (splitDays < 2) return [[key, list]];
  const accounts = [...new Set(list.map((t) => t.account_id))];
  return accounts.map((id) => [`${key}@${id}`, list.filter((t) => t.account_id === id)]);
}

/**
 * The usual payment to each credit card, from what goes out of bank accounts. Empty unless every card
 * in use gets a monthly one: a card paid now and then, or from elsewhere, can't be planned for. A card
 * gets a payment when the same amount shows up on it within a few days.
 */
function detectCardPayments(txns: RecurringCandidate[], today: string): RecurringItem[] {
  const groups = new Map<string, RecurringCandidate[]>();
  const cardsInUse = new Set<string>();
  for (const t of txns) {
    if (t.account_type === 'credit' && t.amount > 0 && t.date > addDays(today, -CARD_IN_USE_DAYS))
      cardsInUse.add(t.account_id);
    if (!isCardPayment(t) || t.pending) continue;
    const key = `card:${merchantKey(t)}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const monthly = getCadence('monthly');
  const items: RecurringItem[] = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    const byDate = sumByDay(list);
    const last = byDate[byDate.length - 1];
    if (hasStopped(last.date, monthly, today)) continue;
    const dates = byDate.slice(-6).map((t) => t.date);
    const intervals = dates.slice(1).map((d, i) => daysBetween(dates[i], d));
    if (dates.length < 3 || pickCadence(intervals, dates)?.id !== 'monthly') return [];
    const amount = median(byDate.slice(-3).map((t) => t.amount));
    items.push(
      buildItem({ key, list, byDate, cadence: monthly, amount, variable: true, priceChange: null, pay: null, today }),
    );
  }
  const paid = txns.filter((t) => items.some((i) => i.transaction_ids.includes(t.transaction_id)));
  const getsPaid = (card: string) =>
    txns.some(
      (t) =>
        t.account_id === card &&
        t.amount < 0 &&
        t.date > addDays(today, -CARD_IN_USE_DAYS) &&
        paid.some(
          (p) =>
            Math.abs(p.amount + t.amount) < 0.01 && Math.abs(daysBetween(p.date, t.date)) <= CARD_PAYMENT_DAYS_APART,
        ),
    );
  return [...cardsInUse].every(getsPaid) ? items : [];
}

const isCardPayment = (t: RecurringCandidate): boolean =>
  t.is_card_payment === 1 && t.category_kind === 'transfer' && t.account_type === 'depository' && t.amount > 0;

// Not seen for well over one cycle: probably cancelled.
const hasStopped = (last: string, cadence: Cadence, today: string): boolean =>
  daysBetween(last, today) > cadence.days * 1.6 + 3;

function buildItem({
  key,
  list,
  byDate,
  cadence,
  amount,
  variable,
  priceChange,
  pay,
  today,
}: {
  key: string;
  list: RecurringCandidate[];
  byDate: RecurringCandidate[];
  cadence: Cadence;
  amount: number;
  variable: boolean;
  priceChange: RecurringItem['price_change'];
  pay: PayMatch | null;
  today: string;
}): RecurringItem {
  const last = byDate[byDate.length - 1];
  const next = pay ? getPaydayAfter(pay.schedule, last.date) : nextDate(cadence, last.date, today).next;
  return {
    key,
    name: last.merchant_name || last.name,
    category: last.category,
    cadence: cadence.id,
    cadence_label: cadence.label,
    month_days: cadence.monthDays ?? null,
    schedule: pay?.schedule ?? null,
    amount: round2(amount),
    monthly_cost: round2((amount * 30.4) / cadence.days),
    variable,
    first_date: byDate[0].date,
    last_date: last.date,
    next_date: next,
    overdue: next < today,
    days_until: daysBetween(today, next),
    occurrences: byDate.length,
    account_id: last.account_id,
    fund_id: last.fund_id,
    price_change: priceChange,
    transaction_ids: list.map((t) => t.transaction_id),
  };
}

/**
 * @param txns transactions with date, amount, name, merchant_name, category, category_kind
 * @param today 'YYYY-MM-DD'
 * @returns { bills: [...], income: [...], card_payments: [...] }
 */
export function detectRecurring(txns: RecurringCandidate[], today: string): Recurring {
  const groups = new Map<string, RecurringCandidate[]>();
  for (const t of txns) {
    if (t.category_kind === 'transfer' || t.pending) continue;
    const isIncome = t.amount < 0;
    const key = `${isIncome ? 'in' : 'out'}:${merchantKey(t)}`;
    if (!merchantKey(t)) continue;
    const group = groups.get(key);
    if (group) group.push(t);
    else groups.set(key, [t]);
  }

  const bills: RecurringItem[] = [];
  const income: RecurringItem[] = [];
  const payees = [...groups].flatMap(([key, list]) =>
    key.startsWith('in:') ? splitByAccount(key, list) : [[key, list] as const],
  );
  for (const [key, list] of payees) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    const byDate = sumByDay(list);
    const isIncome = key.startsWith('in:');
    // Pay is told by its schedule, so a raise, a bonus or a payday moved off a weekend doesn't hide it.
    const pay =
      isIncome && byDate[byDate.length - 1].category_kind === 'income'
        ? findPaySchedule(byDate.map((t) => ({ date: t.date, amount: -t.amount })))
        : null;
    if (pay) {
      const cadence = payCadence(pay);
      if (hasStopped(byDate[byDate.length - 1].date, cadence, today)) continue;
      const { amount, variable } = pay;
      income.push(buildItem({ key, list, byDate, cadence, amount, variable, priceChange: null, pay, today }));
      continue;
    }
    const minCount = byDate.length >= 2 && daysBetween(byDate[0].date, byDate[byDate.length - 1].date) >= 350 ? 2 : 3;
    if (byDate.length < minCount) continue;

    const dates = byDate.map((t) => t.date);
    const intervals = dates.slice(1).map((d, i) => daysBetween(dates[i], d));
    const cadence = pickCadence(intervals, dates);
    if (!cadence) continue;

    const variableCategory = VARIABLE_CATEGORIES.has(byDate[byDate.length - 1].category);
    const recent = byDate.slice(-6);
    let priceChange: RecurringItem['price_change'] = null;
    let variable = false;
    if (isIncome || variableCategory) {
      // Paychecks and utilities wobble a bit around a typical amount.
      const typical = median(recent.map((t) => Math.abs(t.amount)));
      if (!recent.every((t) => isNearAmount(t.amount, typical, isIncome))) continue;
      variable = variableCategory && new Set(recent.map((t) => Math.abs(t.amount).toFixed(2))).size > 1;
    } else {
      // Subscriptions charge the exact same amount each time. One step up or
      // down (a price change) is fine; anything else is just a store you visit often.
      const runs: { amount: number; count: number; date: string }[] = [];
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
    if (hasStopped(last.date, cadence, today)) continue;
    const amount = Math.abs(last.amount);
    const entry = buildItem({ key, list, byDate, cadence, amount, variable, priceChange, pay: null, today });
    (isIncome ? income : bills).push(entry);
  }
  bills.sort((a, b) => a.next_date.localeCompare(b.next_date));
  income.sort((a, b) => a.next_date.localeCompare(b.next_date));
  return { bills, income, card_payments: detectCardPayments(txns, today) };
}

/** The income whose dates count as paydays: not interest and the like, next to a paycheck. */
export function getPaychecks<T extends { amount: number }>(income: T[]): T[] {
  const biggest = Math.max(0, ...income.map((i) => i.amount));
  return income.filter((i) => i.amount >= biggest * MIN_PAYDAY_SHARE);
}

// Every date a recurring item is expected between `from` and `to` (inclusive).
export function occurrencesBetween(
  item: Pick<RecurringItem, 'next_date' | 'cadence' | 'month_days' | 'schedule'>,
  from: string,
  to: string,
): string[] {
  if (item.schedule) return getPaydaysBetween(item.schedule, from > item.next_date ? from : item.next_date, to);
  const out: string[] = [];
  let d = item.next_date;
  const cadence = getCadence(item.cadence);
  for (let i = 0; i < 60 && d <= to; i++) {
    if (d >= from) out.push(d);
    d = nextDate({ ...cadence, monthDays: item.month_days }, d, from).next;
  }
  return out;
}

// Beyond this many times what a bill usually costs, a charge is something else bought there.
const ONE_OFF_TIMES = 3;

// Right after a $999 phone from the shop that bills $10 a month, detection takes it for a new price.
// The next charge there tells which it was; until there is one, a jump this big is taken for a purchase.
function withoutOneOff(bill: RecurringItem, txns: RecurringCandidate[]): RecurringItem {
  const change = bill.price_change;
  if (!change || change.on !== bill.last_date) return bill;
  const later = txns.filter(
    (t) => !t.pending && t.amount > 0 && t.date > bill.last_date && `out:${merchantKey(t)}` === bill.key,
  );
  const next = sumByDay(later.sort((x, y) => x.date.localeCompare(y.date)))[0]?.amount;
  const isOneOff =
    next === undefined
      ? change.to > change.from * ONE_OFF_TIMES
      : Math.abs(next - change.from) < Math.abs(next - change.to);
  return isOneOff ? { ...bill, amount: change.from, price_change: null } : bill;
}

// A bill's own charges: at about its amount or what it cost before it went up, or an amount charged twice in a row,
// which is what it cost before that. A utility's are all the bill, whatever the season makes of it, but not a phone
// bought from the phone company. Its transaction_ids hold everything bought there. Several on one day count as one,
// as in detection.
function getBillCharges(bill: RecurringItem, txns: RecurringCandidate[]): RecurringCandidate[] {
  const ids = new Set(bill.transaction_ids);
  const charges = txns.filter((t) => ids.has(t.transaction_id)).sort((a, b) => a.date.localeCompare(b.date));
  const days = [...Map.groupBy(charges, (t) => t.date).values()].map((list) => ({
    list,
    total: sumMoney(list, (t) => t.amount),
  }));
  const typical = median(days.map((d) => d.total));
  const isBill = (total: number, i: number): boolean => {
    if (VARIABLE_CATEGORIES.has(bill.category) && total <= typical * ONE_OFF_TIMES) return true;
    if (days[i - 1]?.total === total || days[i + 1]?.total === total) return true;
    return [bill.amount, bill.price_change?.from].some((a) => a !== undefined && isNearAmount(total, a, false));
  };
  return days.flatMap(({ list, total }, i) => (isBill(total, i) ? list : []));
}

// The pending charges (or deposits) that look like this bill (or paycheck): same merchant, about
// the same amount. Several on one day count as one, as in detection. A card payment can be any amount.
function getPendingMatches(item: RecurringItem, txns: RecurringCandidate[]): RecurringCandidate[] {
  const isCard = item.key.startsWith('card:');
  const byDate = new Map<string, RecurringCandidate[]>();
  for (const t of txns) {
    if (!t.pending || (isCard ? !isCardPayment(t) : t.category_kind === 'transfer')) continue;
    const key = `${isCard ? 'card' : t.amount < 0 ? 'in' : 'out'}:${merchantKey(t)}`;
    if (key !== item.key && `${key}@${t.account_id}` !== item.key) continue;
    byDate.set(t.date, [...(byDate.get(t.date) ?? []), t]);
  }
  return [...byDate.values()]
    .filter((day) => {
      const total = day.reduce((s, t) => s + t.amount, 0);
      // Pay found by its schedule can come with a bonus or a raise.
      if (item.schedule) return -total >= item.amount * MIN_PENDING_PAY;
      return isCard || isNearAmount(total, item.amount, total < 0);
    })
    .flat();
}

// Detection leaves pending transactions out, but a bill whose charge is pending has already left the
// balance (ForecastService.getCashAccounts). It isn't late or still to come: its next date moves
// on, once per day charged, and past a cycle that was skipped before the charge. A pending paycheck
// moves on too when the balance already has it; otherwise it still counts on its day.
function settlePending(item: RecurringItem, pending: RecurringCandidate[], today: string): RecurringItem {
  const matched = getPendingMatches(item, pending).filter(
    (t) => t.date > item.last_date && (t.amount > 0 || t.pending_in_balance === 1),
  );
  if (!matched.length) return item;
  const days = [...new Set(matched.map((t) => t.date))].sort();
  const cadence = getCadence(item.cadence);
  let next = item.next_date;
  if (item.schedule) next = getPaydayAfter(item.schedule, days[days.length - 1]);
  else {
    for (const day of days) {
      do next = nextDate({ ...cadence, monthDays: item.month_days }, next, today).next;
      while (next <= day);
    }
  }
  return {
    ...item,
    next_date: next,
    overdue: next < today,
    days_until: daysBetween(today, next),
    transaction_ids: [...item.transaction_ids, ...matched.map((t) => t.transaction_id)],
  };
}

export class RecurringService implements IReadonlyRecurringService {
  #recurringReport: IReadonlyRecurringReport;

  constructor({ recurringReport }: { recurringReport: IReadonlyRecurringReport }) {
    this.#recurringReport = recurringReport;
  }

  getRecurring(today: string): Recurring {
    const txns = this.#recurringReport.getTransactionsSince(addDays(today, -RECURRING_LOOKBACK_DAYS));
    const found = detectRecurring(txns, today);
    const pending = txns.filter((t) => t.pending && t.date <= today);
    const settle = (items: RecurringItem[]) =>
      items.map((i) => settlePending(i, pending, today)).sort((a, b) => a.next_date.localeCompare(b.next_date));
    return {
      bills: settle(found.bills),
      income: settle(found.income),
      card_payments: settle(found.card_payments),
    };
  }

  // Detection judges a bill by its last charges and drops one that stopped, so what was a bill on a
  // past day is found from the charges up to then: with later ones, a price rise since is all it sees.
  // A monthly bill takes three charges to find, so the ends of the next two months are looked at too:
  // one that has stopped since isn't found from today's.
  getPastBills(days: string[], today: string): PastBills {
    const transactionIds = new Set<string>();
    const priceChanges = new Map<string, PastBills['price_changes'][number]>();
    const [first] = [...days, today].sort();
    const txns = this.#recurringReport.getPastTransactionsSince(addDays(first, -RECURRING_LOOKBACK_DAYS));
    const monthsAfter = days.flatMap((d) => [1, 2].map((n) => lastDayOfMonth(shiftMonth(monthOf(d), n))));
    for (const day of new Set([...days, ...monthsAfter.filter((d) => d < today), today])) {
      const from = addDays(day, -RECURRING_LOOKBACK_DAYS);
      const known = txns.filter((t) => t.date >= from && t.date <= day);
      for (const found of detectRecurring(known, day).bills) {
        const bill = withoutOneOff(found, txns);
        for (const t of [...getBillCharges(bill, known), ...getPendingMatches(bill, known)])
          transactionIds.add(t.transaction_id);
        const change = bill.price_change;
        if (change && days.includes(day)) priceChanges.set(`${bill.key}:${change.on}`, { name: bill.name, ...change });
      }
    }
    return { transaction_ids: transactionIds, price_changes: [...priceChanges.values()] };
  }

  // Bills and paychecks for the Bills screen, with the monthly cost of the bills.
  getRecurringSummary(today: string): RecurringSummary {
    const { bills, income } = this.getRecurring(today);
    const strip = ({ transaction_ids, schedule, fund_id, ...rest }: RecurringItem) => rest;
    return {
      bills: bills.map(strip),
      income: income.map(strip),
      monthly_total: round2(bills.reduce((s, b) => s + b.monthly_cost, 0)),
    };
  }

  // The bills and paychecks still to come this month, and what they add up to. An expected date
  // counts from the first of the month, so one that's late (due earlier this month, not in yet)
  // still counts. Detection leaves pending transactions out, so a pending one from the same
  // merchant for about the same amount joins the item's transaction_ids (so it isn't also counted
  // as everyday spending), and one dated this month pays its next date here.
  getRecurringLeftThisMonth(today: string): RecurringLeft {
    const txns = this.#recurringReport.getTransactionsSince(addDays(today, -RECURRING_LOOKBACK_DAYS));
    const { bills, income } = detectRecurring(txns, today);
    const month = monthOf(today);
    const first = `${month}-01`;
    const last = lastDayOfMonth(month);
    const left = (items: RecurringItem[]) =>
      items.map((item) => {
        const matched = getPendingMatches(item, txns);
        const paid = new Set(matched.filter((t) => t.date >= first).map((t) => t.date)).size;
        const dates = occurrencesBetween(item, first, last).slice(paid);
        return {
          item: { ...item, transaction_ids: [...item.transaction_ids, ...matched.map((t) => t.transaction_id)] },
          total: dates.length * item.amount,
        };
      });
    const billsLeft = left(bills);
    const incomeLeft = left(income);
    return {
      bills: billsLeft.map((b) => b.item),
      bills_due: round2(billsLeft.reduce((s, b) => s + b.total, 0)),
      income_expected: round2(incomeLeft.reduce((s, b) => s + b.total, 0)),
    };
  }
}
