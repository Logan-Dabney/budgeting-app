// The bill calendar and the day-by-day checking balance projection behind it (and behind the
// low balance alert). CalendarService (../calendar-service.ts) fills these.
import type { Recurring } from './recurring-service.ts';

/** A bill or paycheck on its expected day; `late` marks a bill expected but not seen yet. */
export type ProjectionEvent = {
  date: string;
  name: string;
  amount: number;
  type: 'bill' | 'income';
  late?: boolean;
};

/** The projected checking balance each day: its low point (after bills) and the day's end. */
export type BalanceProjection = {
  accounts: string[];
  start_balance: number;
  daily_spend: number;
  events: ProjectionEvent[];
  days: { date: string; low: number; balance: number }[];
};

/** Everything the calendar screen shows for one month. */
export type BillCalendar = {
  month: string;
  today: string;
  threshold: number;
  accounts: string[];
  start_balance: number | null;
  daily_spend: number | null;
  projected: boolean;
  max_month: string;
  totals: { bills: number; bills_paid: number; bills_due: number; income: number; funds_due: number };
  end_balance: number | null;
  low: unknown;
  days: { date: string; items: Record<string, unknown>[]; balance?: number; low?: number; below?: boolean }[];
};

export interface IReadonlyCalendarService {
  /**
   * The checking balance day by day from `today` to `to`. Pass `recurring` when it's already
   * been worked out for today.
   */
  getBalanceProjection(today: string, to: string, options?: { recurring?: Recurring }): BalanceProjection;
  /** One month ('YYYY-MM') of the bill calendar. */
  getBillCalendar(today: string, month: string, options?: { recurring?: Recurring }): BillCalendar;
}
