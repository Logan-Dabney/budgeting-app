// The receipts table. Statements run inside whatever transaction the caller has open.
import type { IReceiptStore } from '../interfaces/receipt-store.ts';
import type { ReceiptInfo, ReceiptPhoto, NewReceipt } from '../types/receipt.ts';
import { BaseStore } from './base-store.ts';

export class ReceiptStore extends BaseStore implements IReceiptStore {
  #forTransaction = this.db.prepare<[transactionId: string], ReceiptInfo>(`
      SELECT id, transaction_id, mime, bytes, created_at FROM receipts
      WHERE transaction_id = ? ORDER BY id`);
  #countForTransaction = this.db.prepare<[transactionId: string], { n: number }>(
    'SELECT COUNT(*) AS n FROM receipts WHERE transaction_id = ?',
  );
  #byId = this.db.prepare<[id: number], ReceiptInfo>(
    'SELECT id, transaction_id, mime, bytes, created_at FROM receipts WHERE id = ?',
  );
  #photo = this.db.prepare<[id: number], ReceiptPhoto>('SELECT id, mime, data FROM receipts WHERE id = ?');
  #insert = this.db.prepare<NewReceipt, { id: number }>(`
      INSERT INTO receipts (transaction_id, mime, bytes, data) VALUES (:transaction_id, :mime, :bytes, :data)
      RETURNING id`);
  #delete = this.db.prepare<[id: number]>('DELETE FROM receipts WHERE id = ?');
  #move = this.db.prepare<{ fromId: string; toId: string }>(
    'UPDATE receipts SET transaction_id = :toId WHERE transaction_id = :fromId',
  );

  getReceiptsForTransaction(transactionId: string): ReceiptInfo[] {
    return this.#forTransaction.all(transactionId);
  }

  countReceiptsForTransaction(transactionId: string): number {
    return this.#countForTransaction.getAggregate(transactionId).n;
  }

  getReceiptById(id: number): ReceiptInfo | undefined {
    return this.#byId.get(id);
  }

  getReceiptPhoto(id: number): ReceiptPhoto | undefined {
    return this.#photo.get(id);
  }

  insertReceipt(receipt: NewReceipt): number {
    // INSERT ... RETURNING always returns the row it inserted.
    return this.#insert.get({
      transaction_id: receipt.transaction_id,
      mime: receipt.mime,
      bytes: receipt.bytes,
      data: receipt.data,
    })!.id;
  }

  deleteReceipt(id: number): boolean {
    return this.#delete.run(id).changes > 0;
  }

  moveReceipts(fromTransactionId: string, toTransactionId: string): void {
    this.#move.run({ fromId: fromTransactionId, toId: toTransactionId });
  }
}
