// The receipts table. Statements run inside whatever transaction the caller has open.
// A deleted photo keeps its row, with deleted_at set, until it is purged, so Undo can put it
// back; every read here leaves such rows out.
import type { IReceiptStore } from '../interfaces/receipt-store.ts';
import type { ReceiptInfo, ReceiptPhoto, NewReceipt } from '../types/receipt.ts';
import { BaseStore } from './base-store.ts';

export class ReceiptStore extends BaseStore implements IReceiptStore {
  #forTransaction = this.db.prepare<[transactionId: string], ReceiptInfo>(`
      SELECT id, transaction_id, mime, bytes, created_at FROM receipts
      WHERE transaction_id = ? AND deleted_at IS NULL ORDER BY id`);
  #countForTransaction = this.db.prepare<[transactionId: string], { n: number }>(
    'SELECT COUNT(*) AS n FROM receipts WHERE transaction_id = ? AND deleted_at IS NULL',
  );
  #byId = this.db.prepare<[id: number], ReceiptInfo>(
    'SELECT id, transaction_id, mime, bytes, created_at FROM receipts WHERE id = ? AND deleted_at IS NULL',
  );
  #photo = this.db.prepare<[id: number], ReceiptPhoto>(
    'SELECT id, mime, data FROM receipts WHERE id = ? AND deleted_at IS NULL',
  );
  #insert = this.db.prepare<NewReceipt, { id: number }>(`
      INSERT INTO receipts (transaction_id, mime, bytes, data) VALUES (:transaction_id, :mime, :bytes, :data)
      RETURNING id`);
  #markDeleted = this.db.prepare<{ id: number; at: string }>(
    'UPDATE receipts SET deleted_at = :at WHERE id = :id AND deleted_at IS NULL',
  );
  #restore = this.db.prepare<[id: number]>(
    'UPDATE receipts SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL',
  );
  #deletedTransaction = this.db.prepare<[id: number], { transaction_id: string }>(
    'SELECT transaction_id FROM receipts WHERE id = ? AND deleted_at IS NOT NULL',
  );
  #purge = this.db.prepare<[before: string]>('DELETE FROM receipts WHERE deleted_at IS NOT NULL AND deleted_at <= ?');
  #move = this.db.prepare<{ fromId: string; toId: string }>(
    'UPDATE receipts SET transaction_id = :toId WHERE transaction_id = :fromId',
  );

  getReceiptsForTransaction(transactionId: string): ReceiptInfo[] {
    return this.#forTransaction.all(transactionId);
  }

  countReceiptsForTransaction(transactionId: string): number {
    return this.#countForTransaction.getOrThrow(transactionId).n;
  }

  getReceiptById(id: number): ReceiptInfo | undefined {
    return this.#byId.get(id);
  }

  getReceiptPhoto(id: number): ReceiptPhoto | undefined {
    return this.#photo.get(id);
  }

  insertReceipt(receipt: NewReceipt): number {
    return this.#insert.getOrThrow({
      transaction_id: receipt.transaction_id,
      mime: receipt.mime,
      bytes: receipt.bytes,
      data: receipt.data,
    }).id;
  }

  markReceiptDeleted(id: number, at: string): boolean {
    return this.#markDeleted.run({ id, at }).changes > 0;
  }

  getDeletedReceiptTransaction(id: number): string | undefined {
    return this.#deletedTransaction.get(id)?.transaction_id;
  }

  restoreReceipt(id: number): boolean {
    return this.#restore.run(id).changes > 0;
  }

  purgeDeletedReceipts(before: string): number {
    return Number(this.#purge.run(before).changes);
  }

  moveReceipts(fromTransactionId: string, toTransactionId: string): void {
    this.#move.run({ fromId: fromTransactionId, toId: toTransactionId });
  }
}
