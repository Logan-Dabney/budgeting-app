// The tax_tags table. Statements run inside whatever transaction the caller has open.
import type { Database } from '../database.ts';
import type { Statement } from '../statement.ts';
import type { ITaxTagStore } from '../interfaces/tax-tag-store.ts';

export class TaxTagStore implements ITaxTagStore {
  #upsert: Statement<{ transactionId: string; tag: string }>;
  #delete: Statement<[transactionId: string]>;

  constructor(db: Database) {
    this.#upsert = db.prepare(`
      INSERT INTO tax_tags (transaction_id, tag) VALUES (:transactionId, :tag)
      ON CONFLICT(transaction_id) DO UPDATE SET tag = excluded.tag, updated_at = datetime('now')`);
    this.#delete = db.prepare('DELETE FROM tax_tags WHERE transaction_id = ?');
  }

  upsertTaxTag(transactionId: string, tag: string): void {
    this.#upsert.run({ transactionId, tag });
  }

  deleteTaxTag(transactionId: string): void {
    this.#delete.run(transactionId);
  }
}
