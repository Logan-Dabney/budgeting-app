// The simplefin_accounts table. Statements run inside whatever transaction the caller has open.
import type { ISimplefinAccountStore } from '../interfaces/simplefin-account-store.ts';
import type {
  NewSimplefinAccount,
  RejoinedSimplefinAccount,
  SimplefinAccountPosition,
  SimplefinAccountRow,
} from '../types/simplefin.ts';
import { BaseStore } from './base-store.ts';

export class SimplefinAccountStore extends BaseStore implements ISimplefinAccountStore {
  #byId = this.db.prepare<[accountId: string], SimplefinAccountRow>(
    'SELECT * FROM simplefin_accounts WHERE account_id = ?',
  );
  #all = this.db.prepare<[], SimplefinAccountRow>('SELECT * FROM simplefin_accounts');
  #insert = this.db.prepare<NewSimplefinAccount>(
    'INSERT INTO simplefin_accounts (account_id, conn_id, remote_id, added_on) VALUES (:account_id, :conn_id, :remote_id, :added_on)',
  );
  #update = this.db.prepare<SimplefinAccountPosition>(`
      UPDATE simplefin_accounts SET synced_through = :synced_through, history_before = :history_before,
        last_error = :last_error, missing_since = :missing_since, in_last_answer = :in_last_answer
      WHERE account_id = :account_id`);
  #rejoin = this.db.prepare<RejoinedSimplefinAccount>(`
      UPDATE simplefin_accounts SET conn_id = :conn_id, remote_id = :remote_id,
        missing_since = NULL, last_error = NULL, in_last_answer = 1
      WHERE account_id = :account_id`);

  getSimplefinAccountById(accountId: string): SimplefinAccountRow | undefined {
    return this.#byId.get(accountId);
  }

  getSimplefinAccounts(): SimplefinAccountRow[] {
    return this.#all.all();
  }

  insertSimplefinAccount(account: NewSimplefinAccount): void {
    this.#insert.run({
      account_id: account.account_id,
      conn_id: account.conn_id,
      remote_id: account.remote_id,
      added_on: account.added_on,
    });
  }

  updateSimplefinAccount(account: SimplefinAccountPosition): void {
    this.#update.run({
      account_id: account.account_id,
      synced_through: account.synced_through,
      history_before: account.history_before,
      last_error: account.last_error,
      missing_since: account.missing_since,
      in_last_answer: account.in_last_answer,
    });
  }

  rejoinSimplefinAccount(account: RejoinedSimplefinAccount): void {
    this.#rejoin.run(account);
  }
}
