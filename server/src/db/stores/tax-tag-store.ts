// The tax_tags table. Statements run inside whatever transaction the caller has open.
import { BaseStore } from './base-store.ts';
import type { ITaxTagStore } from '../interfaces/tax-tag-store.ts';

export class TaxTagStore extends BaseStore implements ITaxTagStore {
  #upsert = this.db.prepare<{ transactionId: string; tag: string }>(`
      INSERT INTO tax_tags (transaction_id, tag) VALUES (:transactionId, :tag)
      ON CONFLICT(transaction_id) DO UPDATE SET tag = excluded.tag, updated_at = datetime('now')`);
  #delete = this.db.prepare<[transactionId: string]>('DELETE FROM tax_tags WHERE transaction_id = ?');
  // A tag already set on the posted one wins.
  #carry = this.db.prepare<{ pendingId: string; postedId: string }>(`
      INSERT INTO tax_tags (transaction_id, tag)
        SELECT :postedId, tag FROM tax_tags WHERE transaction_id = :pendingId
      ON CONFLICT(transaction_id) DO NOTHING`);

  upsertTaxTag(transactionId: string, tag: string): void {
    this.#upsert.run({ transactionId, tag });
  }

  deleteTaxTag(transactionId: string): void {
    this.#delete.run(transactionId);
  }

  copyTaxTagToPosted(pendingId: string, postedId: string): void {
    this.#carry.run({ pendingId, postedId });
  }
}
