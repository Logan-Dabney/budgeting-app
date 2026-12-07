// The shapes CalendarService takes and returns (../interfaces/calendar-service.ts).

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

/** The first stretch where the projected balance falls under the threshold (findLowBalance). */
export type LowBalance = {
  starts: string;
  date: string;
  balance: number;
  bills: { name: string; amount: number; date: string }[];
  payday: { name: string; date: string; amount: number } | null;
};

/** A bill, paycheck or sinking fund due date on a calendar day. */
export type CalendarItem = {
  key: string;
  name: string;
  category: string | null;
  type: 'bill' | 'income' | 'fund';
  amount: number;
  status: 'paid' | 'pending' | 'late' | 'upcoming' | 'past';
  /** Bills and paychecks. */
  cadence_label?: string;
  variable?: boolean;
  /** Sinking funds: what is saved, on the fund's next due date. */
  saved?: number | null;
  emoji?: string;
};

/** One day of the calendar, with the projected balance on the days ahead. */
export type CalendarDay = { date: string; items: CalendarItem[]; balance?: number; low?: number; below?: boolean };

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
  low: LowBalance | null;
  days: CalendarDay[];
};
