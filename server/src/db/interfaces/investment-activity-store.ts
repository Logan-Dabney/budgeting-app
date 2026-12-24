// The investment_transactions table: buys, sells, dividends and deposits from
// brokerage syncs (domains/accounts/sync-service.ts). Totals for the investments
// screen and the monthly report.
import type { SyncedActivity, InvestmentCashKind } from '../types/investment-activity.ts';

export interface IReadonlyInvestmentActivityStore {
  /** Whether any activity was saved for these accounts. */
  hasActivityForAccounts(accountIds: string[]): boolean;
  /** Whether everyone sees any of an account's activity, also of a private one. */
  hasSharedActivityOf(accountId: string): boolean;
  /**
   * Cash of one kind from `from` up to and including `to` (no end when left out), as a
   * positive number; null when there is none.
   */
  getSharedInvestmentCashTotal(kind: InvestmentCashKind, from: string, to?: string): number | null;
}

export interface IInvestmentActivityStore extends IReadonlyInvestmentActivityStore {
  /** Plaid can revise recent entries, so a known one is replaced. */
  upsertInvestmentActivity(activity: SyncedActivity): void;
  /** Like ITransactionStore's: an account becomes private from `before` on, or, with null, everyone's again. */
  setStaysShared(accountId: string, before: string | null): void;
  /** What stays shared of a private account goes to another account, one everyone sees. */
  moveSharedActivity(fromId: string, toId: string): void;
}
