// Sinking funds and their groups: the plan (balances and the monthly set-aside), what went in
// and out, and choosing which fund paid for a transaction. FundService (../fund-service.ts)
// fills these.
import type { TransactionFund } from '../../../db/types/transaction.ts';
import type { FundPlan } from '../../../../../shared/types/funds.ts';
import type { FlatFund, FundLabel, FundActivityItem, FundNeed } from '../types/fund.ts';

export interface IReadonlyFundService {
  /** The label of every fund and group, by id. */
  getFundLabels(): Map<number, FundLabel>;
  /** The id as a number, or null for none (null, undefined or ''). 400 for an unknown fund. */
  checkFundId(id: unknown): number | null;
  /** The plan for the month `today` ('YYYY-MM-DD') is in. */
  getFundPlan(today: string): FundPlan;
  /**
   * What each fund still needs this month, and in the ones after it: `months` months in all, each month's
   * money assumed put in and each due date's target spent. Months that need nothing are left out.
   */
  getFundNeeds(today: string, months: number): FundNeed[];
  /** What went in and out of a fund and its groups, newest first. 404 for an unknown fund. */
  getFundActivity(id: unknown, limit?: number): FundActivityItem[];
  /** Every due date between two days (repeating funds can land more than once), for the bill calendar. */
  getFundDueDates(from: string, to: string, today: string): { date: string; fund: FlatFund }[];
}

export interface IFundService extends IReadonlyFundService {
  /** Returns the new fund's id. 400 for a bad fund. */
  createFund(body: Record<string, unknown> | undefined): number;
  /** Returns its id. 404 or 400. */
  updateFund(id: unknown, body: Record<string, unknown> | undefined): number;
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
