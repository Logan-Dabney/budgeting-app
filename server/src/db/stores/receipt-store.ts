// The receipts table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IReceiptStore } from '../interfaces/receipt-store.ts';
import type { ReceiptInfo, ReceiptPhoto, NewReceipt } from '../types/receipt.ts';
import { row, rows } from '../rows.ts';

export class ReceiptStore implements IReceiptStore {
  #forTransaction: StatementSync;
  #countForTransaction: StatementSync;
  #byId: StatementSync;
  #photo: StatementSync;
  #insert: StatementSync;
  #delete: StatementSync;
  #move: StatementSync;

  constructor(db: DatabaseSync) {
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
    return rows<ReceiptInfo>(this.#forTransaction.all(transactionId));
  }

  countReceiptsForTransaction(transactionId: string): number {
    return this.#countForTransaction.get(transactionId).n as number;
  }

  getReceiptById(id: number): ReceiptInfo | undefined {
    return row<ReceiptInfo>(this.#byId.get(id));
  }

  getReceiptPhoto(id: number): ReceiptPhoto | undefined {
    return row<ReceiptPhoto>(this.#photo.get(id));
  }

  insertReceipt(receipt: NewReceipt): number {
    return this.#insert.get({
      transaction_id: receipt.transaction_id,
      mime: receipt.mime,
      bytes: receipt.bytes,
      data: receipt.data,
    }).id as number;
  }

  deleteReceipt(id: number): boolean {
    return this.#delete.run(id).changes > 0;
  }

  moveReceipts(fromTransactionId: string, toTransactionId: string): void {
    this.#move.run({ fromId: fromTransactionId, toId: toTransactionId });
  }
}
