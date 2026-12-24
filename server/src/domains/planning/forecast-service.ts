// Projects the checking balance from today through the next paycheck: known bills
// on their expected dates (payday's too), plus your usual day-to-day spending.
import { addDays, daysBetween, lastDayOfMonth, monthOf } from '../../utils/dates.ts';
import { getPaychecks, occurrencesBetween } from './recurring-service.ts';
import { round2, roundToStep } from '../../utils/money.ts';
import { PROJECTION_ROUNDING } from '../../config/constants.ts';
import type { IReadonlyAccountStore } from '../../db/interfaces/account-store.ts';
import type { IReadonlyTransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { IReadonlyForecastReport } from '../../db/interfaces/forecast-report.ts';
import type { IReadonlyRecurringService } from './interfaces/recurring-service.ts';
import type { Recurring, RecurringItem } from './types/recurring.ts';
import type { IReadonlyForecastService } from './interfaces/forecast-service.ts';
import type { CashAccounts, CashFlow, CashForecast, DailyBalance, ForecastEvent } from './types/forecast.ts';
import type { MonthProjection } from '../../../../shared/types/budget.ts';

/**
 * The balance each day from `today` to `to`. Within a day bills come out before the paycheck lands,
 * payday included, so `low` is what's left after bills.
 */
export function getDailyBalances(
  { balance: start, daily_spend: dailySpend, events }: Pick<CashFlow, 'balance' | 'daily_spend' | 'events'>,
  today: string,
  to: string,
): DailyBalance[] {
  const days: DailyBalance[] = [];
  let balance = start;
  for (let i = 0; i <= daysBetween(today, to); i++) {
    const date = addDays(today, i);
    if (i > 0) balance -= dailySpend;
    const todays = events.filter((e) => e.date === date);
    for (const e of todays) if (e.type !== 'income') balance += e.amount;
    const low = balance;
    for (const e of todays) if (e.type === 'income') balance += e.amount;
    days.push({ date, low, balance });
  }
  return days;
}

export class ForecastService implements IReadonlyForecastService {
  #readonlyAccountStore: IReadonlyAccountStore;
  #readonlyTransactionStore: IReadonlyTransactionStore;
  #forecastReport: IReadonlyForecastReport;
  #recurringService: IReadonlyRecurringService;

  constructor({
    readonlyAccountStore,
    readonlyTransactionStore,
    forecastReport,
    recurringService,
  }: {
    readonlyAccountStore: IReadonlyAccountStore;
    readonlyTransactionStore: IReadonlyTransactionStore;
    forecastReport: IReadonlyForecastReport;
    recurringService: IReadonlyRecurringService;
  }) {
    this.#readonlyAccountStore = readonlyAccountStore;
    this.#readonlyTransactionStore = readonlyTransactionStore;
    this.#forecastReport = forecastReport;
    this.#recurringService = recurringService;
  }

  // The checking accounts the forecast follows (or everyday cash accounts when
  // none is labelled checking) and their combined spendable balance.
  getCashAccounts(): CashAccounts {
    const depository = this.#readonlyAccountStore.getSharedAccountsOfType('depository');
    let cash = depository.filter((a) => a.subtype === 'checking');
    if (cash.length === 0) cash = depository.filter((a) => a.subtype !== 'savings' && a.subtype !== 'cd');
    // The current balance doesn't have pending charges taken off yet; the available one does.
    const balance = cash.reduce(
      (s, a) =>
        s +
        (a.balance_available ?? (a.balance_current ?? 0) - this.#forecastReport.getPendingChargesTotal(a.account_id)),
      0,
    );
    return { accounts: cash, balance };
  }

  // Usual everyday spending per day: the last 90 days of spending that isn't a known bill.
  getEverydaySpendPerDay(today: string, bills: RecurringItem[]): number {
    return this.#getSpendPerDay(today, bills, new Set());
  }

  #getSpendPerDay(today: string, bills: RecurringItem[], skipAccounts: Set<string>): number {
    const billTxnIds = new Set(bills.flatMap((b) => b.transaction_ids));
    const recent = this.#forecastReport.getExpenseLinesAfter(addDays(today, -90), today);
    const everyday = recent
      .filter((t) => !billTxnIds.has(t.transaction_id) && !skipAccounts.has(t.account_id))
      .reduce((s, t) => s + t.amount, 0);
    const oldest = this.#readonlyTransactionStore.getFirstSharedTransactionDate();
    const spanDays = Math.min(90, Math.max(1, oldest ? daysBetween(oldest, today) : 90));
    return Math.max(0, everyday / spanDays);
  }

  // Every bill, card payment and paycheck on its day, for the cash accounts. A late one that takes
  // money out counts today; a late paycheck doesn't count until it's in.
  // Card spending leaves checking when the card is paid. So with a usual payment to every card, those
  // payments count, and what goes on the cards doesn't; without, card spending counts day by day.
  getCashFlow(today: string, to: string, { bills, income, card_payments: cardPayments }: Recurring): CashFlow {
    const cash = this.getCashAccounts();
    const cashIds = new Set(cash.accounts.map((a) => a.account_id));
    const cardIds = new Set(
      cardPayments.length > 0
        ? this.#readonlyAccountStore.getSharedAccountsOfType('credit').map((a) => a.account_id)
        : [],
    );
    const events: ForecastEvent[] = [];
    const addOut = (item: RecurringItem, type: 'bill' | 'card') => {
      const event = {
        name: item.name,
        amount: -item.amount,
        type,
        ...(item.fund_id === null ? {} : { fund_id: item.fund_id }),
      };
      if (item.overdue) events.push({ ...event, date: today, late: true });
      for (const date of occurrencesBetween(item, today, to)) events.push({ ...event, date });
    };
    for (const bill of bills) if (!cardIds.has(bill.account_id)) addOut(bill, 'bill');
    for (const payment of cardPayments) addOut(payment, 'card');
    for (const inc of income) {
      // Pay that goes into savings doesn't reach checking.
      if (!cashIds.has(inc.account_id)) continue;
      for (const date of occurrencesBetween(inc, today, to))
        events.push({ date, name: inc.name, amount: inc.amount, type: 'income' });
    }
    events.sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount);
    return { ...cash, daily_spend: this.#getSpendPerDay(today, bills, cardIds), events };
  }

  getCashForecast(today: string, { recurring }: { recurring?: Recurring } = {}): CashForecast {
    const found = recurring ?? this.#recurringService.getRecurring(today);
    const cashIds = new Set(this.getCashAccounts().accounts.map((a) => a.account_id));

    // The next paycheck on or after today.
    let payday: CashForecast['payday'] = null;
    for (const inc of getPaychecks(found.income.filter((i) => cashIds.has(i.account_id)))) {
      const date = occurrencesBetween(inc, today, addDays(today, 45))[0];
      if (date && (!payday || date < payday.date)) payday = { date, name: inc.name, amount: inc.amount };
    }
    const endDate = payday?.date ?? addDays(today, 14);
    const flow = this.getCashFlow(today, endDate, found);
    const { accounts: cash, balance: startBalance, daily_spend: dailySpend, events } = flow;
    const days = getDailyBalances(flow, today, endDate);
    let low = { date: today, balance: startBalance };
    for (const d of days) if (d.low < low.balance) low = { date: d.date, balance: d.low };

    return {
      today,
      accounts: cash.map((a) => a.name),
      start_balance: round2(startBalance),
      payday,
      end_date: endDate,
      daily_spend: round2(dailySpend),
      bills_total: round2(-events.filter((e) => e.type !== 'income').reduce((s, e) => s + e.amount, 0)),
      events: events.map(({ fund_id: _fund, ...e }) => ({ ...e, amount: round2(e.amount) })),
      points: days.map((d) => ({ date: d.date, balance: round2(d.balance) })),
      low: { date: low.date, balance: round2(low.balance) },
      end_balance: round2(days[days.length - 1].balance),
    };
  }

  // Where today's month is heading: what came in and went out so far, plus the paychecks still
  // expected, minus the bills still due (RecurringService.getRecurringLeftThisMonth: late ones
  // count, pending ones are paid) and the usual everyday spending for the days left.
  getMonthEndProjection(today: string, soFar: { income: number; spent: number }): MonthProjection {
    const end = lastDayOfMonth(monthOf(today));
    const {
      bills,
      bills_due: billsDue,
      income_expected: incomeExpected,
    } = this.#recurringService.getRecurringLeftThisMonth(today);
    const daysLeft = daysBetween(today, end);
    const everyday = this.getEverydaySpendPerDay(today, bills) * daysLeft;
    const leftover = soFar.income + incomeExpected - soFar.spent - billsDue - everyday;
    return {
      date: end,
      // + 0 turns -0 into 0.
      leftover: roundToStep(leftover, PROJECTION_ROUNDING) + 0,
      income_so_far: round2(soFar.income),
      spent_so_far: round2(soFar.spent),
      income_expected: round2(incomeExpected),
      bills_due: round2(billsDue),
      everyday_spending: round2(everyday),
      days_left: daysLeft,
    };
  }
}
