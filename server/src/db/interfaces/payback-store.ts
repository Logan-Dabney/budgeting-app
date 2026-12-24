// The paybacks table: what paid an owed part of a charge back (domains/transactions/payback-service.ts).
import type { NewPayback, PaybackRow } from '../types/payback.ts';

export interface IReadonlyPaybackStore {
  getPaybackById(id: number): PaybackRow | undefined;
  /** What was paid back on a part so far, 0 when nothing was. */
  getPaidBackOnSplit(splitId: number): number;
  /** How much of a transaction already pays parts back, 0 when none of it does. */
  getAmountPayingBack(transactionId: string): number;
  /** What a transaction pays back, the newest link first. */
  getPaybacksFromTransactionNewestFirst(transactionId: string): PaybackRow[];
  hasPayback(splitId: number, transactionId: string): boolean;
  /** Whether a transaction pays back another one, or is paid back by one; cash doesn't count. */
  hasLinkedPayback(transactionId: string): boolean;
  /** Whether everyone sees a payment but not the charge it pays back, or the other way round: never saved like that. */
  hasPaybackSeenInPart(): boolean;
}

export interface IPaybackStore extends IReadonlyPaybackStore {
  insertPayback(payback: NewPayback): void;
  setPaybackAmount(id: number, amount: number): void;
  deletePayback(id: number): void;
  /** A transaction is replaced by another one: what it paid back, the other one did. */
  movePaybacksToTransaction(fromId: string, toId: string): void;
}
