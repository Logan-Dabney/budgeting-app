// The simplefin_moved_transactions table. Statements run inside whatever transaction the caller has open.
import type { ISimplefinMovedTransactionStore } from '../interfaces/simplefin-moved-transaction-store.ts';
import type { MovedTransactionMatch } from '../types/simplefin-moved-transaction.ts';
import { BaseStore } from './base-store.ts';

export class SimplefinMovedTransactionStore extends BaseStore implements ISimplefinMovedTransactionStore {
  // Writes this table, so it lives here although it reads transactions. An account that moves again
  // starts over: its transactions get new ids once more.
  #insertOfAccount = this.db.prepare<[accountId: string]>(`
      INSERT OR REPLACE INTO simplefin_moved_transactions (transaction_id)
      SELECT transaction_id FROM transactions WHERE account_id = ? AND pending = 0 AND import_source IS NULL`);
  #setNewId = this.db.prepare<{ transaction_id: string; new_id: string; by_day_only: number }>(
    'UPDATE simplefin_moved_transactions SET new_id = :new_id, by_day_only = :by_day_only WHERE transaction_id = :transaction_id',
  );

  insertMovedTransactions(accountId: string): void {
    this.#insertOfAccount.run(accountId);
  }

  setMovedTransactionNewId(match: MovedTransactionMatch): void {
    this.#setNewId.run({ ...match, by_day_only: match.by_day_only ? 1 : 0 });
  }
}
