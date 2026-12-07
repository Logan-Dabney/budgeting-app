// Sinking funds and their groups: the plan (balances and the monthly set-aside), what went in
// and out, and choosing which fund paid for a transaction. FundService (../fund-service.ts)
// fills these.
import type { TransactionFund } from '../../../db/types/transaction.ts';

/** A fund or group in the plan, with its balance and this month's set-aside. */
export type FundPlanItem = {
  id: number;
  parent_id: number | null;
  name: string;
  emoji: string | null;
  target_amount: number | null;
  due_date: string | null;
  repeat_months: number;
  monthly_amount: number | null;
  starting_balance: number;
  next_due: string | null;
  past_due: boolean;
  months_left: number | null;
  balance: number;
  contributed: number;
  spent: number;
  spent_this_month: number;
  transactions: number;
  need: number;
  funded: boolean;
  short: number;
  monthly: number;
  contributed_this_month: number;
  still_this_month: number;
  /** A fund's groups (funds only). */
  groups?: FundPlanItem[];
  /** The fund and its groups added up (funds only). */
  total?: {
    balance: number;
    target: number;
    monthly: number;
    still_this_month: number;
    spent_this_month: number;
    next_due: string | null;
  };
};

/** Every fund, groups nested under their fund, for one month. */
export type FundPlan = {
  month: string;
  funds: FundPlanItem[];
  totals: { balance: number; monthly: number; still_this_month: number; spent_this_month: number };
};

/** A fund or group from the flat list, with its full label ("Car › Registration"). */
export type FlatFund = FundPlanItem & { label: string };

/** A fund's label and the emoji it shows with (a group shows its fund's). */
export type FundLabel = { label: string; emoji: string };

/** A line of a fund's activity: money put in (by hand or at month end) or spending it paid for. */
export type FundActivityItem = { kind: string; date: string; amount: number; fund_id: number } & Record<
  string,
  unknown
>;

export interface IReadonlyFundService {
  /** The label of every fund and group, by id. */
  getFundLabels(): Map<number, FundLabel>;
  /** The id as a number, or null for none (null, undefined or ''). 400 for an unknown fund. */
  checkFundId(id: unknown): number | null;
  /** The plan for the month `today` ('YYYY-MM-DD') is in. */
  getFundPlan(today: string): FundPlan;
  /** What went in and out of a fund and its groups, newest first. 404 for an unknown fund. */
  getFundActivity(id: unknown, limit?: number): FundActivityItem[];
  /** Every due date between two days (repeating funds can land more than once), for the bill calendar. */
  getFundDueDates(from: string, to: string, today: string): { date: string; fund: FlatFund }[];
}

export interface IFundService extends IReadonlyFundService {
  /** Returns the new fund's id. 400 for a bad fund. */
  createFund(body: unknown): number;
  /** Returns its id. 404 or 400. */
  updateFund(id: unknown, body: unknown): number;
  /** Deletes the fund and its groups, and lets the rules pick funds again; returns the ids deleted. */
  deleteFund(id: unknown): number[];
  /** Money put in (positive) or taken out (negative) by hand; returns its id. */
  addFundContribution(
    fundId: unknown,
    contribution: { amount?: unknown; note?: unknown; date?: string },
    today: string,
  ): number;
  /** 404, or 400 for one a month end made. */
  deleteFundContribution(id: unknown): void;
  /** A fund or group, null for "not from a fund", or 'auto' to let the rules choose. 404 for an unknown transaction. */
  setTransactionFund(transactionId: string, fundId: unknown): TransactionFund | undefined;
  /** After a sync: a pending charge that posted keeps the fund you picked for it. */
  carryFundsToPosted(added?: { transaction_id: string; pending_transaction_id?: string | null }[]): void;
}
