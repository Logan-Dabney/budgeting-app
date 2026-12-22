// The simplefin_pending_pairs table: pending charges whose posted one is already in. Caller:
// domains/accounts/simplefin-sync-service.ts.
import type { SimplefinPendingPairRow } from '../types/simplefin-pending-pair.ts';

export interface ISimplefinPendingPairStore {
  getPendingPairs(): SimplefinPendingPairRow[];
  /** The pair goes by itself when either transaction is deleted. */
  insertPendingPair(pair: SimplefinPendingPairRow): void;
}
