// Who owes whom between the people who share the app. SharedCostService (../shared-cost-service.ts) fills this.
import type { BulkFields, TransactionBefore } from '../../../../../shared/types/transactions.ts';
import type {
  CostShare,
  SharedPayment,
  ShareBefore,
  ShareChange,
  SharedBalance,
  SharedEntry,
} from '../../../../../shared/types/shared-costs.ts';

export interface IReadonlySharedCostService {
  /** Map of transaction_id -> how it is shared, for those that are. */
  getSharesOfTransactions(transactionIds: string[]): Map<string, CostShare>;
  /** Where `personId` stands with everyone else who uses the app. */
  getBalances(personId: number): SharedBalance[];
  /** What is shared and paid between two people, seen from `personId`'s side. 404 for no such person. */
  getEntries(personId: number, otherId: unknown): SharedEntry[];
}

export interface ISharedCostService extends IReadonlySharedCostService {
  /**
   * Shares a charge with someone, or stops (`person_id` null). body: { person_id, percent } or
   * { person_id, amount }, where person_id is the other of the two. Whoever's account it is on paid. 400 for
   * an account that is everyone's, for money moved or earned, and when `personId` is neither of the two.
   */
  setShare(transactionId: string, personId: number, body: Record<string, unknown> | undefined): ShareChange;
  /** The same for one of several (null stops sharing it). False, changing nothing, when it can't be shared. */
  setShareOfOne(transactionId: string, personId: number, share: BulkFields['share']): boolean;
  /**
   * Undo: puts a share back as it was before a change. 400 when `personId` isn't in it. False, changing nothing,
   * when it can't: two others share the charge by now, or it is on an account of someone else than who paid.
   */
  restoreShare(transactionId: string, personId: number, share: TransactionBefore['share']): boolean;
  /** A sync replaced one transaction by another: the share moves along. */
  moveShare(fromId: string, toId: string): void;
  /** The bank took the charge back: nobody owes anything for it. */
  dropShare(transactionId: string): void;
  /** After charges, their parts or what was paid back on them changed: each share follows its charge. */
  fitSharesToCharges(): void;
  /** The usual split: how much, in percent, the other one pays. Charges already shared stay as they are. */
  setUsualSplit(personId: number, otherId: unknown, percent: unknown): void;
  /**
   * Records that `from_id`, who owes, paid `amount` (all of it when left out) on `paid_on` (today). Gives the
   * payment's id. 409 when the other one owes by now.
   */
  addPayment(personId: number, otherId: unknown, body: Record<string, unknown> | undefined, today: string): number;
  /** 404 when it isn't between `personId` and someone. */
  deletePayment(personId: number, id: unknown): SharedPayment;
  /** Undo of that, with what it gave back. Not held to what is owed now, which can have changed since the payment. */
  restorePayment(personId: number, body: Record<string, unknown> | undefined, today: string): number;
  /** Stops sharing a charge, also one that is gone from the app (null: that can't be undone). 404 as for deletePayment. */
  deleteSharedCost(personId: number, id: unknown): ShareBefore | null;
}
