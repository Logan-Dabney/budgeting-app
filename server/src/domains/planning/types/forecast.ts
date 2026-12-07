// The shapes ForecastService takes and returns (../interfaces/forecast-service.ts).
import type { AccountRow } from '../../../db/types/account.ts';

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
