// The tax_tags table. Statements run inside whatever transaction the caller has open.
import { UsesDatabase } from '../database.ts';
import type { ITaxTagStore } from '../interfaces/tax-tag-store.ts';

export class TaxTagStore extends UsesDatabase implements ITaxTagStore {
  #upsert = this.db.prepare<{ transactionId: string; tag: string }>(`
      INSERT INTO tax_tags (transaction_id, tag) VALUES (:transactionId, :tag)
      ON CONFLICT(transaction_id) DO UPDATE SET tag = excluded.tag, updated_at = datetime('now')`);
  #delete = this.db.prepare<[transactionId: string]>('DELETE FROM tax_tags WHERE transaction_id = ?');

  upsertTaxTag(transactionId: string, tag: string): void {
    this.#upsert.run({ transactionId, tag });
  }

  deleteTaxTag(transactionId: string): void {
    this.#delete.run(transactionId);
  }
}
