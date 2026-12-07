// The tax_tags table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import { Statement } from '../statement.ts';
import type { ITaxTagStore } from '../interfaces/tax-tag-store.ts';

export class TaxTagStore implements ITaxTagStore {
  #upsert: Statement<{ transactionId: string; tag: string }>;
  #delete: Statement<[transactionId: string]>;

  constructor(db: DatabaseSync) {
    this.#upsert = new Statement(
      db,
      `
      INSERT INTO tax_tags (transaction_id, tag) VALUES (:transactionId, :tag)
      ON CONFLICT(transaction_id) DO UPDATE SET tag = excluded.tag, updated_at = datetime('now')`,
    );
    this.#delete = new Statement(db, 'DELETE FROM tax_tags WHERE transaction_id = ?');
  }

  upsertTaxTag(transactionId: string, tag: string): void {
    this.#upsert.run({ transactionId, tag });
  }

  deleteTaxTag(transactionId: string): void {
    this.#delete.run(transactionId);
  }
}
