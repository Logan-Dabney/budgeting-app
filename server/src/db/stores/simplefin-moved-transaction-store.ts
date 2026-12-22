// The simplefin_moved_transactions table. Statements run inside whatever transaction the caller has open.
import type { ISimplefinMovedTransactionStore } from '../interfaces/simplefin-moved-transaction-store.ts';
import { BaseStore } from './base-store.ts';

export class SimplefinMovedTransactionStore extends BaseStore implements ISimplefinMovedTransactionStore {
  // Writes this table, so it lives here although it reads transactions. An account that moves again
  // starts over: its transactions get new ids once more.
  #insertOfAccount = this.db.prepare<[accountId: string]>(`
      INSERT OR REPLACE INTO simplefin_moved_transactions (transaction_id)
      SELECT transaction_id FROM transactions WHERE account_id = ? AND pending = 0 AND import_source IS NULL`);
  #setNewId = this.db.prepare<{ transactionId: string; newId: string }>(
    'UPDATE simplefin_moved_transactions SET new_id = :newId WHERE transaction_id = :transactionId',
  );

  insertMovedTransactions(accountId: string): void {
    this.#insertOfAccount.run(accountId);
  }

  setMovedTransactionNewId(transactionId: string, newId: string): void {
    this.#setNewId.run({ transactionId, newId });
  }
}
