// The receipts table. Statements run inside whatever transaction the caller has open.
import type { IReceiptStore } from '../interfaces/receipt-store.ts';
import type { ReceiptInfo, ReceiptPhoto, NewReceipt } from '../types/receipt.ts';
import type { Database } from '../database.ts';
import type { Statement } from '../statement.ts';

export class ReceiptStore implements IReceiptStore {
  #forTransaction: Statement<[transactionId: string], ReceiptInfo>;
  #countForTransaction: Statement<[transactionId: string], { n: number }>;
  #byId: Statement<[id: number], ReceiptInfo>;
  #photo: Statement<[id: number], ReceiptPhoto>;
  #insert: Statement<NewReceipt, { id: number }>;
  #delete: Statement<[id: number]>;
  #move: Statement<{ fromId: string; toId: string }>;

  constructor(db: Database) {
    this.#forTransaction = db.prepare(`
      SELECT id, transaction_id, mime, bytes, created_at FROM receipts
      WHERE transaction_id = ? ORDER BY id`);
    this.#countForTransaction = db.prepare('SELECT COUNT(*) AS n FROM receipts WHERE transaction_id = ?');
    this.#byId = db.prepare('SELECT id, transaction_id, mime, bytes, created_at FROM receipts WHERE id = ?');
    this.#photo = db.prepare('SELECT id, mime, data FROM receipts WHERE id = ?');
    this.#insert = db.prepare(`
      INSERT INTO receipts (transaction_id, mime, bytes, data) VALUES (:transaction_id, :mime, :bytes, :data)
      RETURNING id`);
    this.#delete = db.prepare('DELETE FROM receipts WHERE id = ?');
    this.#move = db.prepare('UPDATE receipts SET transaction_id = :toId WHERE transaction_id = :fromId');
  }

  getReceiptsForTransaction(transactionId: string): ReceiptInfo[] {
    return this.#forTransaction.all(transactionId);
  }

  countReceiptsForTransaction(transactionId: string): number {
    return this.#countForTransaction.get(transactionId).n;
  }

  getReceiptById(id: number): ReceiptInfo | undefined {
    return this.#byId.get(id);
  }

  getReceiptPhoto(id: number): ReceiptPhoto | undefined {
    return this.#photo.get(id);
  }

  insertReceipt(receipt: NewReceipt): number {
    return this.#insert.get({
      transaction_id: receipt.transaction_id,
      mime: receipt.mime,
      bytes: receipt.bytes,
      data: receipt.data,
    }).id;
  }

  deleteReceipt(id: number): boolean {
    return this.#delete.run(id).changes > 0;
  }

  moveReceipts(fromTransactionId: string, toTransactionId: string): void {
    this.#move.run({ fromId: fromTransactionId, toId: toTransactionId });
  }
}
