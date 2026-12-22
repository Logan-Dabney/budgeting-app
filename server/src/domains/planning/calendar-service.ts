// Bill calendar: every bill and paycheck in a month on its day, what's
// already been paid, and the projected checking balance for the days ahead,
// so a low point shows up before it happens.
import { addDays, addMonths, daysBetween, lastDayOfMonth } from '../../utils/dates.ts';
import { occurrencesBetween } from './recurring-service.ts';
import { round2 } from '../../utils/money.ts';
import type { IReadonlyTransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { IReadonlyRecurringService } from './interfaces/recurring-service.ts';
import type { Recurring, RecurringItem } from './types/recurring.ts';
import type { IReadonlyForecastService } from './interfaces/forecast-service.ts';
import type { IReadonlyBudgetSettingsService } from '../budget/interfaces/budget-settings-service.ts';
import type { IReadonlyFundService } from '../funds/interfaces/fund-service.ts';
import type { IReadonlyCalendarService } from './interfaces/calendar-service.ts';
import type {
  BalanceProjection,
  BillCalendar,
  CalendarDay,
  CalendarItem,
  LowBalance,
  ProjectionEvent,
} from './types/calendar.ts';

// How far ahead the calendar projects balances.
export const MAX_MONTHS_AHEAD = 3;

/**
 * The first stretch within `horizonDays` where the projected balance falls
 * under `threshold`: when it starts, its lowest point and the bill(s) that
 * push it there. Null when the balance stays above the threshold.
 */
export function findLowBalance(
  projection: Pick<BalanceProjection, 'days' | 'events'>,
  threshold: number,
): LowBalance | null {
  const { days, events } = projection;
  const start = days.findIndex((d) => d.low < threshold);
  if (start === -1) return null;
  let lowest = days[start];
  for (let i = start + 1; i < days.length && days[i - 1].balance < threshold; i++) {
    if (days[i].low < lowest.low) lowest = days[i];
  }
  const bills = events.filter((e) => e.type === 'bill' && e.date >= days[start].date && e.date <= lowest.date);
  const payday = events.find((e) => e.type === 'income' && e.date >= lowest.date);
  return {
    starts: days[start].date,
    date: lowest.date,
    balance: lowest.low,
    bills: bills.map((e) => ({ name: e.name, amount: -e.amount, date: e.date })),
    payday: payday ? { name: payday.name, date: payday.date, amount: payday.amount } : null,
  };
}

export class CalendarService implements IReadonlyCalendarService {
  #readonlyTransactionStore: IReadonlyTransactionStore;
  #recurringService: IReadonlyRecurringService;
  #forecastService: IReadonlyForecastService;
  #budgetSettingsService: IReadonlyBudgetSettingsService;
  #fundService: IReadonlyFundService;

  constructor({
    readonlyTransactionStore,
    recurringService,
    forecastService,
    budgetSettingsService,
    fundService,
  }: {
    readonlyTransactionStore: IReadonlyTransactionStore;
    recurringService: IReadonlyRecurringService;
    forecastService: IReadonlyForecastService;
    budgetSettingsService: IReadonlyBudgetSettingsService;
    fundService: IReadonlyFundService;
  }) {
    this.#readonlyTransactionStore = readonlyTransactionStore;
    this.#recurringService = recurringService;
    this.#forecastService = forecastService;
    this.#budgetSettingsService = budgetSettingsService;
    this.#fundService = fundService;
  }

  /**
   * Projects the checking balance day by day from `today` to `to`: every known
   * bill and paycheck on its expected date, plus usual everyday spending.
   * Bills that are late (expected but not seen yet) are counted today.
   */
  getBalanceProjection(today: string, to: string, { recurring }: { recurring?: Recurring } = {}): BalanceProjection {
    const { bills, income } = recurring ?? this.#recurringService.getRecurring(today);
    const { accounts, balance: startBalance } = this.#forecastService.getCashAccounts();
    const dailySpend = this.#forecastService.getEverydaySpendPerDay(today, bills);

    const events: ProjectionEvent[] = [];
    for (const b of bills) {
      if (b.overdue) events.push({ date: today, name: b.name, amount: -b.amount, type: 'bill', late: true });
      for (const date of occurrencesBetween(b, today, to))
        events.push({ date, name: b.name, amount: -b.amount, type: 'bill' });
    }
    for (const inc of income) {
      for (const date of occurrencesBetween(inc, today, to))
        events.push({ date, name: inc.name, amount: inc.amount, type: 'income' });
    }
    events.sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount);

    // Within a day bills come out before the paycheck lands, so the day's low
    // point is what's left after bills (the same rule the payday forecast uses).
    const days: BalanceProjection['days'] = [];
    let balance = startBalance;
    for (let i = 0; i <= daysBetween(today, to); i++) {
      const date = addDays(today, i);
      if (i > 0) balance -= dailySpend;
      const todays = events.filter((e) => e.date === date);
      for (const e of todays) if (e.type === 'bill') balance += e.amount;
      const low = balance;
      for (const e of todays) if (e.type === 'income') balance += e.amount;
      days.push({ date, low: round2(low), balance: round2(balance) });
    }
    return {
      accounts: accounts.map((a) => a.name),
      start_balance: round2(startBalance),
      daily_spend: round2(dailySpend),
      events: events.map((e) => ({ ...e, amount: round2(e.amount) })),
      days,
    };
  }

  /** Everything the calendar screen shows for one month ('YYYY-MM'). */
  getBillCalendar(today: string, month: string, { recurring }: { recurring?: Recurring } = {}): BillCalendar {
    const settings = this.#budgetSettingsService.getBudgetSettings();
    const threshold = settings.lowBalanceAmount;
    const rec = recurring ?? this.#recurringService.getRecurring(today);
    const from = `${month}-01`;
    const to = lastDayOfMonth(month);
    const maxDate = lastDayOfMonth(addMonths(`${today.slice(0, 7)}-01`, MAX_MONTHS_AHEAD).slice(0, 7));

    const days = new Map<string, CalendarDay>();
    for (let d = from; d <= to; d = addDays(d, 1)) days.set(d, { date: d, items: [] });
    // Every date from `from` to `to` has its day.
    const dayOf = (date: string): CalendarDay => {
      const day = days.get(date);
      if (!day) throw new Error(`${date} is not in ${month}`);
      return day;
    };

    // Already paid or received: the actual transactions of known bills and paychecks.
    const known = new Map<string, { item: RecurringItem; type: 'bill' | 'income' }>();
    for (const b of rec.bills) for (const id of b.transaction_ids) known.set(id, { item: b, type: 'bill' });
    for (const inc of rec.income) for (const id of inc.transaction_ids) known.set(id, { item: inc, type: 'income' });
    if (from <= today) {
      const rows = this.#readonlyTransactionStore.getTransactionsBetween(from, to < today ? to : today);
      for (const t of rows) {
        const k = known.get(t.transaction_id);
        if (!k) continue;
        dayOf(t.date).items.push({
          key: k.item.key,
          name: k.item.name,
          category: k.type === 'income' ? 'Income' : k.item.category,
          type: k.type,
          amount: round2(Math.abs(t.amount)),
          status: t.pending ? 'pending' : 'paid',
          cadence_label: k.item.cadence_label,
          variable: k.item.variable,
        });
      }
    }

    // Still to come (from today on), plus bills that are late.
    if (to >= today && from <= maxDate) {
      const add = (item: RecurringItem, type: 'bill' | 'income') => {
        if (type === 'bill' && item.overdue && item.next_date >= from && item.next_date <= to) {
          dayOf(item.next_date).items.push(entry(item, type, 'late'));
        }
        for (const date of occurrencesBetween(item, from > today ? from : today, to)) {
          const day = dayOf(date);
          // A bill paid today already shows as paid.
          if (date === today && day.items.some((x) => x.key === item.key)) continue;
          day.items.push(entry(item, type, 'upcoming'));
        }
      };
      for (const b of rec.bills) add(b, 'bill');
      for (const inc of rec.income) add(inc, 'income');
    }

    // Projected balance for today and the days ahead. Without an account to follow there is none:
    // a balance of $0 would read as a warning.
    let projection: BalanceProjection | null = null;
    let low: LowBalance | null = null;
    const { accounts: cashAccounts } = this.#forecastService.getCashAccounts();
    if (cashAccounts.length > 0 && to >= today && from <= maxDate) {
      projection = this.getBalanceProjection(today, to > maxDate ? maxDate : to, { recurring: rec });
      for (const p of projection.days) {
        const day = days.get(p.date);
        if (day) Object.assign(day, { balance: p.balance, low: p.low, below: p.low < threshold });
      }
      const shown = { ...projection, days: projection.days.filter((d) => d.date >= from) };
      low = findLowBalance(shown, threshold);
    }

    // Sinking fund due dates: a reminder of what's coming and how much is saved.
    // They don't change the projected balance (the money is already set aside).
    for (const { date, fund } of this.#fundService.getFundDueDates(from, to, today)) {
      days.get(date)?.items.push({
        key: `fund-${fund.id}`,
        name: fund.label,
        category: 'Sinking fund',
        type: 'fund',
        // getFundDueDates lists only funds with a target above zero.
        amount: fund.target_amount ?? 0,
        status: date < today ? 'past' : 'upcoming',
        saved: date === fund.next_due ? fund.balance : null,
        emoji: fund.emoji || '🪣',
      });
    }

    const list = [...days.values()];
    const order: Record<CalendarItem['type'], number> = { bill: 0, fund: 1, income: 2 };
    for (const d of list)
      d.items.sort((a, b) => (a.type === b.type ? b.amount - a.amount : order[a.type] - order[b.type]));
    const sum = (pred: (x: CalendarItem) => boolean) =>
      round2(
        list
          .flatMap((d) => d.items)
          .filter(pred)
          .reduce((s, x) => s + x.amount, 0),
      );
    return {
      month,
      today,
      threshold,
      accounts: cashAccounts.map((a) => a.name),
      start_balance: projection?.start_balance ?? null,
      daily_spend: projection?.daily_spend ?? null,
      projected: Boolean(projection),
      max_month: maxDate.slice(0, 7),
      totals: {
        bills: sum((x) => x.type === 'bill'),
        bills_paid: sum((x) => x.type === 'bill' && x.status !== 'upcoming' && x.status !== 'late'),
        bills_due: sum((x) => x.type === 'bill' && (x.status === 'upcoming' || x.status === 'late')),
        income: sum((x) => x.type === 'income'),
        funds_due: sum((x) => x.type === 'fund'),
      },
      end_balance: projection && to <= maxDate ? projection.days[projection.days.length - 1].balance : null,
      low,
      days: list,
    };
  }
}

function entry(item: RecurringItem, type: 'bill' | 'income', status: 'late' | 'upcoming'): CalendarItem {
  return {
    key: item.key,
    name: item.name,
    category: type === 'income' ? 'Income' : item.category,
    type,
    amount: item.amount,
    status,
    cadence_label: item.cadence_label,
    variable: item.variable,
  };
}
