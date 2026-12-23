// Money you're owed back, as the owed routes send it. Shared by the server and the web app. Types only, no values:
// import them with `import type`, so neither app needs this folder when it runs.

// A part of a charge that someone owes you (GET /api/owed lists the ones still open).
export type OwedPart = {
  split_id: number;
  transaction_id: string;
  date: string;
  /** Your name for the charge, else the merchant's, else the bank's. */
  name: string;
  owed_by: string;
  amount: number;
  paid_back: number;
  /** amount - paid_back. 0 once it is paid in full. */
  remaining: number;
  /** The day you stopped expecting it; null while you still do. */
  closed_on: string | null;
};

// One payment toward an owed part (GET /api/transactions/:id/paybacks, from either side).
export type Payback = {
  id: number;
  split_id: number;
  owed_by: string;
  /** The charge that was paid back. */
  charge_id: string;
  charge_name: string;
  charge_date: string;
  /** The transaction the money came in with; null for cash. */
  transaction_id: string | null;
  payment_name: string | null;
  amount: number;
  /** The day it came in: the transaction's own date, or the day you gave for cash. */
  date: string;
};

// Money that came in and may be what someone owes you, best guess first (GET /api/owed/matches). Nothing is
// linked until you say so.
export type PaybackMatch = {
  split_id: number;
  owed_by: string;
  charge_name: string;
  charge_date: string;
  /** What is still owed on that part. */
  remaining: number;
  transaction_id: string;
  payment_name: string;
  payment_date: string;
  /** The whole payment, as a positive number. */
  payment_amount: number;
  account_name: string;
  /** How much of the payment doesn't pay anything back yet. */
  unused: number;
  /** What linking them pays back: the smaller of remaining and unused. */
  amount: number;
  /** remaining and unused are the same. */
  same_amount: boolean;
  /** The payment's description has their name in it. */
  same_name: boolean;
};

// What month end does about money owed back (GET /api/months/:month/suggestions).
export type MonthOwed = {
  /** Parts of this month's charges that others owe or paid: this month's money went out for them. */
  held_back: number;
  /** Money that came in this month and paid back a charge, unless the charge's budget or fund already has it. */
  paid_back: number;
  /** What is still to come back for this month's charges. */
  still_owed: number;
};
