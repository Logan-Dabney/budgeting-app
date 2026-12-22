// The simplefin_accounts table. Statements run inside whatever transaction the caller has open.
import type { ISimplefinAccountStore } from '../interfaces/simplefin-account-store.ts';
import type { SimplefinAccountRow } from '../types/simplefin.ts';
import { BaseStore } from './base-store.ts';

export class SimplefinAccountStore extends BaseStore implements ISimplefinAccountStore {
  #byId = this.db.prepare<[accountId: string], SimplefinAccountRow>(
    'SELECT * FROM simplefin_accounts WHERE account_id = ?',
  );
  #all = this.db.prepare<[], SimplefinAccountRow>('SELECT * FROM simplefin_accounts');
  #insert = this.db.prepare<Pick<SimplefinAccountRow, 'account_id' | 'conn_id' | 'remote_id'>>(
    'INSERT INTO simplefin_accounts (account_id, conn_id, remote_id) VALUES (:account_id, :conn_id, :remote_id)',
  );
  #update = this.db.prepare<Omit<SimplefinAccountRow, 'conn_id' | 'remote_id'>>(`
      UPDATE simplefin_accounts SET synced_through = :synced_through, history_before = :history_before,
        last_error = :last_error, missing_since = :missing_since
      WHERE account_id = :account_id`);

  getSimplefinAccountById(accountId: string): SimplefinAccountRow | undefined {
    return this.#byId.get(accountId);
  }

  getSimplefinAccounts(): SimplefinAccountRow[] {
    return this.#all.all();
  }

  insertSimplefinAccount(account: Pick<SimplefinAccountRow, 'account_id' | 'conn_id' | 'remote_id'>): void {
    this.#insert.run({ account_id: account.account_id, conn_id: account.conn_id, remote_id: account.remote_id });
  }

  updateSimplefinAccount(account: Omit<SimplefinAccountRow, 'conn_id' | 'remote_id'>): void {
    this.#update.run({
      account_id: account.account_id,
      synced_through: account.synced_through,
      history_before: account.history_before,
      last_error: account.last_error,
      missing_since: account.missing_since,
    });
  }
}
