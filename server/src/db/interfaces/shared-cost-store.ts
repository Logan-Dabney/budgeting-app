// The shared_costs table: charges one person paid and another owes a part of.
import type { NewSharedCost, SharedCostFit, SharedCostRow } from '../types/shared-cost.ts';

export interface IReadonlySharedCostStore {
  getSharedCostById(id: number): SharedCostRow | undefined;
  getSharedCostOfTransaction(transactionId: string): SharedCostRow | undefined;
  getSharedCostsOfTransactions(transactionIds: string[]): SharedCostRow[];
}

export interface ISharedCostStore extends IReadonlySharedCostStore {
  /** A charge is shared once: sharing it again replaces how. */
  upsertSharedCost(cost: NewSharedCost): void;
  setSharedCostFit(fit: SharedCostFit): void;
  deleteSharedCost(id: number): void;
  deleteSharedCostOfTransaction(transactionId: string): void;
  /** A transaction is replaced by another one, which keeps its own share if it has one. */
  moveSharedCostToTransaction(fromId: string, toId: string): void;
}
