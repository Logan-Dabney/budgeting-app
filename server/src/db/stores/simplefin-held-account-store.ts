// The simplefin_held_accounts table. Statements run inside whatever transaction the caller has open.
import type { ISimplefinHeldAccountStore } from '../interfaces/simplefin-held-account-store.ts';
import type { SimplefinHeldAccountRow } from '../types/simplefin-held-account.ts';
import { BaseStore } from './base-store.ts';

export class SimplefinHeldAccountStore extends BaseStore implements ISimplefinHeldAccountStore {
  #all = this.db.prepare<[], SimplefinHeldAccountRow>(
    'SELECT * FROM simplefin_held_accounts ORDER BY institution_name, name, held_id',
  );
  #byId = this.db.prepare<[heldId: string], SimplefinHeldAccountRow>(
    'SELECT * FROM simplefin_held_accounts WHERE held_id = ?',
  );
  #insert = this.db.prepare<SimplefinHeldAccountRow>(`
      INSERT INTO simplefin_held_accounts (held_id, item_id, conn_id, remote_id, name, institution_name, balance, answer,
        replaced_by)
      VALUES (:held_id, :item_id, :conn_id, :remote_id, :name, :institution_name, :balance, :answer,
        :replaced_by)`);
  #markNew = this.db.prepare<[heldId: string]>("UPDATE simplefin_held_accounts SET answer = 'new' WHERE held_id = ?");
  #delete = this.db.prepare<[heldId: string]>('DELETE FROM simplefin_held_accounts WHERE held_id = ?');
  #deleteWaiting = this.db.prepare<[]>('DELETE FROM simplefin_held_accounts WHERE answer IS NULL');

  getHeldAccounts(): SimplefinHeldAccountRow[] {
    return this.#all.all();
  }

  getHeldAccountById(heldId: string): SimplefinHeldAccountRow | undefined {
    return this.#byId.get(heldId);
  }

  insertHeldAccount(account: SimplefinHeldAccountRow): void {
    this.#insert.run(account);
  }

  markHeldAccountNew(heldId: string): void {
    this.#markNew.run(heldId);
  }

  deleteHeldAccount(heldId: string): void {
    this.#delete.run(heldId);
  }

  deleteWaitingAccounts(): void {
    this.#deleteWaiting.run();
  }
}
