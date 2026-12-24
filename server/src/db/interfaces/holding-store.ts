// The holdings table: what each brokerage account holds, replaced on every
// investment sync (domains/accounts/sync-service.ts). Read by taxes.
import type { HoldingRow, SyncedHolding } from '../types/holding.ts';

export interface IReadonlyHoldingStore {
  /** Every holding of the accounts everyone sees, in no set order. */
  getSharedHoldings(): HoldingRow[];
}

export interface IHoldingStore extends IReadonlyHoldingStore {
  deleteHoldingsOfAccount(accountId: string): void;
  insertHolding(holding: SyncedHolding): void;
}
