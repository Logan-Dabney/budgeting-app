// The skipped_accounts table (see interfaces/skipped-account-store.ts).
import type { ISkippedAccountStore } from '../interfaces/skipped-account-store.ts';
import { BaseStore } from './base-store.ts';

export class SkippedAccountStore extends BaseStore implements ISkippedAccountStore {
  #ofLink = this.db.prepare<[itemId: string], { account_id: string }>(
    'SELECT account_id FROM skipped_accounts WHERE item_id = ?',
  );
  #insert = this.db.prepare<{ account_id: string; item_id: string }>(
    'INSERT OR IGNORE INTO skipped_accounts (account_id, item_id) VALUES (:account_id, :item_id)',
  );

  getSkippedAccountIds(itemId: string): Set<string> {
    return new Set(this.#ofLink.all(itemId).map((row) => row.account_id));
  }

  insertSkippedAccount(accountId: string, itemId: string): void {
    this.#insert.run({ account_id: accountId, item_id: itemId });
  }
}
