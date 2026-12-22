// Projects the checking balance from today through the next paycheck: known bills
// on their expected dates (payday's too), plus your usual day-to-day spending.
import { addDays, daysBetween, lastDayOfMonth, monthOf } from '../../utils/dates.ts';
import { occurrencesBetween } from './recurring-service.ts';
import { round2, roundToStep } from '../../utils/money.ts';
import { PROJECTION_ROUNDING } from '../../config/constants.ts';
import type { IReadonlyAccountStore } from '../../db/interfaces/account-store.ts';
import type { IReadonlyTransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { IReadonlyForecastReport } from '../../db/interfaces/forecast-report.ts';
import type { IReadonlyRecurringService } from './interfaces/recurring-service.ts';
import type { Recurring, RecurringItem } from './types/recurring.ts';
import type { IReadonlyForecastService } from './interfaces/forecast-service.ts';
import type { CashAccounts, CashForecast, ForecastEvent } from './types/forecast.ts';
import type { MonthProjection } from '../../../../shared/types/budget.ts';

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
    const depository = this.#readonlyAccountStore.getAccountsOfType('depository');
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
    const billTxnIds = new Set(bills.flatMap((b) => b.transaction_ids));
    const recent = this.#forecastReport.getExpenseLinesAfter(addDays(today, -90), today);
    const everyday = recent.filter((t) => !billTxnIds.has(t.transaction_id)).reduce((s, t) => s + t.amount, 0);
    const oldest = this.#readonlyTransactionStore.getFirstTransactionDate();
    const spanDays = Math.min(90, Math.max(1, oldest ? daysBetween(oldest, today) : 90));
    return Math.max(0, everyday / spanDays);
  }

  getCashForecast(today: string, { recurring }: { recurring?: Recurring } = {}): CashForecast {
    const { accounts: cash, balance: startBalance } = this.getCashAccounts();
    const { bills, income } = recurring ?? this.#recurringService.getRecurring(today);

    // The next paycheck on or after today.
    let payday: CashForecast['payday'] = null;
    for (const inc of income) {
      const date = occurrencesBetween(inc, today, addDays(today, 45))[0];
      if (date && (!payday || date < payday.date)) payday = { date, name: inc.name, amount: inc.amount };
    }
    const endDate = payday?.date ?? addDays(today, 14);

    const dailySpend = this.getEverydaySpendPerDay(today, bills);

    const events: ForecastEvent[] = [];
    for (const bill of bills) {
      // A late bill (expected but not seen yet) is counted today, as the bill calendar does.
      if (bill.overdue) events.push({ date: today, name: bill.name, amount: -bill.amount, type: 'bill' });
      for (const date of occurrencesBetween(bill, today, endDate)) {
        events.push({ date, name: bill.name, amount: -bill.amount, type: 'bill' });
      }
    }
    // Every paycheck that lands on payday, not just the first one found.
    for (const inc of payday ? income : []) {
      for (const date of occurrencesBetween(inc, endDate, endDate)) {
        events.push({ date, name: inc.name, amount: inc.amount, type: 'income' });
      }
    }
    events.sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount);

    // Within a day bills come out before the paycheck lands, payday included, so the lowest point
    // is what's left after bills (the same rule CalendarService.getBalanceProjection uses).
    const points: CashForecast['points'] = [];
    let balance = startBalance;
    let low = { date: today, balance };
    const days = daysBetween(today, endDate);
    for (let i = 0; i <= days; i++) {
      const date = addDays(today, i);
      if (i > 0) balance -= dailySpend;
      for (const e of events) if (e.date === date && e.type === 'bill') balance += e.amount;
      if (balance < low.balance) low = { date, balance };
      for (const e of events) if (e.date === date && e.type === 'income') balance += e.amount;
      points.push({ date, balance: round2(balance) });
    }

    return {
      today,
      accounts: cash.map((a) => a.name),
      start_balance: round2(startBalance),
      payday,
      end_date: endDate,
      daily_spend: round2(dailySpend),
      bills_total: round2(-events.filter((e) => e.type === 'bill').reduce((s, e) => s + e.amount, 0)),
      events: events.map((e) => ({ ...e, amount: round2(e.amount) })),
      points,
      low: { date: low.date, balance: round2(low.balance) },
      end_balance: round2(balance),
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
