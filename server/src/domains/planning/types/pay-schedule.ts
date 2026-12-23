// The shapes pay-schedule.ts takes and returns.

/** What came in from one payee on one day. */
export type Deposit = { date: string; amount: number };

/** When someone gets paid: every so many days from `anchor`, or on days of the month. */
export type PaySchedule = {
  /** 7 or 14; null for days of the month. */
  every_days: number | null;
  /** A payday the others are counted from. */
  anchor: string;
  /** One or two days of the month (31 is the last day); empty with `every_days`. */
  month_days: number[];
  /** A payday on a weekend comes the Friday before. */
  weekend_early: boolean;
};

/** The schedule deposits follow, and what the next one is likely to be. */
export type PayMatch = { schedule: PaySchedule; amount: number; variable: boolean };
