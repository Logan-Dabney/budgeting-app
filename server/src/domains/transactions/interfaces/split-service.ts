// Split transactions: saving a transaction's parts, tagging a part for taxes, and keeping
// splits right after a sync. SplitService (../split-service.ts) fills these. One
// transaction's parts are read from the transactions report.
import type { SplitPart } from '../../../db/types/transaction-report.ts';

export interface IReadonlySplitService {
  /** The parts of many transactions at once, by transaction id. */
  getSplitsOfTransactions(transactionIds: string[]): Map<string, SplitPart[]>;
}

export interface ISplitService extends IReadonlySplitService {
  /**
   * Replaces the transaction's split with these parts (at least two, or one that is owed to you,
   * adding up to its amount to the cent), or removes it for an empty list; returns the parts saved.
   * An owed part left out has to be in `removedOwed`. 404 or 400.
   */
  saveSplits(transactionId: string, parts: unknown, options?: { removedOwed?: unknown }): SplitPart[];
  /** A tax tag id, 'none', or null for the transaction's own tag. 400 or 404. */
  setSplitTaxTag(transactionId: string, splitId: unknown, tag: string | null): void;
  /**
   * A transaction is replaced by another one: its split moves there. The new one's own split wins,
   * unless that would lose what someone owes you or already paid.
   */
  moveSplitsToReplacement(oldId: string, newId: string): void;
  /** After a sync: moves posted charges' splits across, then rebalances; returns how many were rebalanced. */
  carryOverSplits(added?: { transaction_id: string; pending_transaction_id?: string | null }[]): number;
  /** Fits the parts of every split whose total no longer matches; returns how many. */
  rebalanceSplits(): number;
}
