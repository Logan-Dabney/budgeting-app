// The checking balance from today to the next paycheck. ForecastService (../forecast-service.ts)
// fills these; the bill calendar uses the same checking accounts and everyday spending.
import type { AccountRow } from '../../../db/types/account.ts';
import type { Recurring, RecurringItem } from './recurring-service.ts';

/** The checking accounts followed, and their combined spendable balance. */
export type CashAccounts = { accounts: AccountRow[]; balance: number };

/** A bill or paycheck on its expected day in the forecast. */
export type ForecastEvent = { date: string; name: string; amount: number; type: 'bill' | 'income' };

/** The checking balance day by day until the next paycheck. */
export type CashForecast = {
  today: string;
  accounts: string[];
  start_balance: number;
  payday: { date: string; name: string; amount: number } | null;
  end_date: string;
  daily_spend: number;
  bills_total: number;
  events: ForecastEvent[];
  points: { date: string; balance: number }[];
  low: { date: string; balance: number };
  end_balance: number;
};

export interface IReadonlyForecastService {
  /** The checking accounts (or everyday cash accounts when none is labelled checking). */
  getCashAccounts(): CashAccounts;
  /** Usual everyday spending per day: the last 90 days of spending that isn't one of `bills`. */
  getEverydaySpendPerDay(today: string, bills: RecurringItem[]): number;
  /** Pass `recurring` when it's already been worked out for today. */
  getCashForecast(today: string, options?: { recurring?: Recurring }): CashForecast;
}
