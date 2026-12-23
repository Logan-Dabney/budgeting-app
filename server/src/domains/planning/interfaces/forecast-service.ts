// The checking balance from today to the next paycheck. ForecastService (../forecast-service.ts)
// fills these; the bill calendar uses the same checking accounts and everyday spending.
import type { Recurring, RecurringItem } from '../types/recurring.ts';
import type { CashAccounts, CashFlow, CashForecast } from '../types/forecast.ts';
import type { MonthProjection } from '../../../../../shared/types/budget.ts';

export interface IReadonlyForecastService {
  /** The checking accounts (or everyday cash accounts when none is labelled checking). */
  getCashAccounts(): CashAccounts;
  /**
   * What the cash accounts are expected to pay and get from `today` to `to`. A card paid once a month
   * counts as that payment, not as the spending on it.
   */
  getCashFlow(today: string, to: string, recurring: Recurring): CashFlow;
  /**
   * Usual everyday spending per day, on cards too: the last 90 days of spending that isn't one of
   * `bills` and that no sinking fund paid for.
   */
  getEverydaySpendPerDay(today: string, bills: RecurringItem[]): number;
  /** Pass `recurring` when it's already been worked out for today. */
  getCashForecast(today: string, options?: { recurring?: Recurring }): CashForecast;
  /** Where today's month is heading, from what came in (`income`) and went out (`spent`) so far. */
  getMonthEndProjection(today: string, soFar: { income: number; spent: number }): MonthProjection;
}
