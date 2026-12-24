// The shapes ForecastService takes and returns (../interfaces/forecast-service.ts).
import type { AccountRow } from '../../../db/types/account.ts';

/** The checking accounts followed, and their combined spendable balance. */
export type CashAccounts = { accounts: AccountRow[]; balance: number };

/** A bill, card payment or paycheck on its expected day; `late` marks one expected but not seen yet. */
export type ForecastEvent = {
  date: string;
  name: string;
  amount: number;
  type: 'bill' | 'card' | 'income';
  late?: boolean;
  /** The sinking fund that usually pays it. */
  fund_id?: number;
};

/** What goes in and out of the cash accounts from a day on: dated events, and everyday spending per day. */
export type CashFlow = CashAccounts & { daily_spend: number; events: ForecastEvent[] };

/** One day's checking balance: after its bills (`low`), then after any pay (`balance`). */
export type DailyBalance = { date: string; low: number; balance: number };

/** The checking balance day by day until the next paycheck. */
export type CashForecast = {
  today: string;
  accounts: string[];
  start_balance: number;
  payday: { date: string; name: string; amount: number } | null;
  end_date: string;
  daily_spend: number;
  /** Bills and card payments through the last day. */
  bills_total: number;
  events: ForecastEvent[];
  /** Each day's balance: after its bills (`low`), then after any pay (`balance`). */
  points: DailyBalance[];
  low: { date: string; balance: number };
  end_balance: number;
};
