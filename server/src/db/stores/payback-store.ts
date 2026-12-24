// The paybacks table. Statements run inside whatever transaction the caller has open.
import type { IPaybackStore } from '../interfaces/payback-store.ts';
import type { NewPayback, PaybackRow } from '../types/payback.ts';
import { BaseStore } from './base-store.ts';

export class PaybackStore extends BaseStore implements IPaybackStore {
  #byId = this.db.prepare<[id: number], PaybackRow>('SELECT * FROM paybacks WHERE id = ?');
  #onSplit = this.db.prepare<[splitId: number], { total: number }>(
    'SELECT COALESCE(SUM(amount), 0) AS total FROM paybacks WHERE split_id = ?',
  );
  #fromTransaction = this.db.prepare<[transactionId: string], { total: number }>(
    'SELECT COALESCE(SUM(amount), 0) AS total FROM paybacks WHERE transaction_id = ?',
  );
  #newestFrom = this.db.prepare<[transactionId: string], PaybackRow>(
    'SELECT * FROM paybacks WHERE transaction_id = ? ORDER BY id DESC',
  );
  #setAmount = this.db.prepare<{ id: number; amount: number }>('UPDATE paybacks SET amount = :amount WHERE id = :id');
  #pair = this.db.prepare<{ splitId: number; transactionId: string }>(
    'SELECT 1 FROM paybacks WHERE split_id = :splitId AND transaction_id = :transactionId',
  );
  #insert = this.db.prepare<NewPayback>(`
      INSERT INTO paybacks (split_id, transaction_id, amount, paid_on)
      VALUES (:split_id, :transaction_id, :amount, :paid_on)`);
  #delete = this.db.prepare<[id: number]>('DELETE FROM paybacks WHERE id = ?');
  // A payment and the charge it pays back are both seen by everyone, or neither is.
  #linked = this.db.prepare<{ transactionId: string }>(`
      SELECT 1 FROM paybacks p JOIN transaction_splits s ON s.id = p.split_id
      WHERE p.transaction_id = :transactionId OR (s.transaction_id = :transactionId AND p.transaction_id IS NOT NULL) LIMIT 1`);
  #separate = this.db.prepare(`
      UPDATE paybacks SET transaction_id = NULL,
        paid_on = (SELECT date FROM transactions t WHERE t.transaction_id = paybacks.transaction_id)
      WHERE transaction_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM shared_transactions v WHERE v.transaction_id = paybacks.transaction_id)
        != EXISTS (SELECT 1 FROM shared_transactions v JOIN transaction_splits s USING (transaction_id)
          WHERE s.id = paybacks.split_id)`);
  #move = this.db.prepare<{ fromId: string; toId: string }>(
    'UPDATE OR IGNORE paybacks SET transaction_id = :toId WHERE transaction_id = :fromId',
  );

  getPaybackById(id: number): PaybackRow | undefined {
    return this.#byId.get(id);
  }

  getPaidBackOnSplit(splitId: number): number {
    return this.#onSplit.getOrThrow(splitId).total;
  }

  getAmountPayingBack(transactionId: string): number {
    return this.#fromTransaction.getOrThrow(transactionId).total;
  }

  getPaybacksFromTransactionNewestFirst(transactionId: string): PaybackRow[] {
    return this.#newestFrom.all(transactionId);
  }

  hasPayback(splitId: number, transactionId: string): boolean {
    return Boolean(this.#pair.get({ splitId, transactionId }));
  }

  insertPayback(payback: NewPayback): void {
    this.#insert.run({
      split_id: payback.split_id,
      transaction_id: payback.transaction_id,
      amount: payback.amount,
      paid_on: payback.paid_on,
    });
  }

  setPaybackAmount(id: number, amount: number): void {
    this.#setAmount.run({ id, amount });
  }

  deletePayback(id: number): void {
    this.#delete.run(id);
  }

  hasLinkedPayback(transactionId: string): boolean {
    return Boolean(this.#linked.get({ transactionId }));
  }

  separatePaybacks(): void {
    this.#separate.run();
  }

  movePaybacksToTransaction(fromId: string, toId: string): void {
    this.#move.run({ fromId, toId });
  }
}
