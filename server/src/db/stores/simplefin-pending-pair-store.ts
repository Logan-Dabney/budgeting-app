// The simplefin_pending_pairs table. Statements run inside whatever transaction the caller has open.
import type { ISimplefinPendingPairStore } from '../interfaces/simplefin-pending-pair-store.ts';
import type { SimplefinPendingPairRow } from '../types/simplefin-pending-pair.ts';
import { BaseStore } from './base-store.ts';

export class SimplefinPendingPairStore extends BaseStore implements ISimplefinPendingPairStore {
  #all = this.db.prepare<[], SimplefinPendingPairRow>('SELECT * FROM simplefin_pending_pairs');
  #insert = this.db.prepare<SimplefinPendingPairRow>(
    'INSERT INTO simplefin_pending_pairs (pending_id, posted_id) VALUES (:pending_id, :posted_id)',
  );

  getPendingPairs(): SimplefinPendingPairRow[] {
    return this.#all.all();
  }

  insertPendingPair(pair: SimplefinPendingPairRow): void {
    this.#insert.run({ pending_id: pair.pending_id, posted_id: pair.posted_id });
  }
}
