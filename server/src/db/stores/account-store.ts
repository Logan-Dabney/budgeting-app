// The accounts table. Statements run inside whatever transaction the caller has open.
import type { IAccountStore } from '../interfaces/account-store.ts';
import type {
  AccountMadePrivate,
  AccountRow,
  AccountType,
  AccountTypeChange,
  SyncedAccount,
  LenderTerms,
  ManualAccountFields,
  NewManualAccount,
} from '../types/account.ts';
import { PRIVATE_FROM_START } from '../../config/constants.ts';
import { BaseStore } from './base-store.ts';

export class AccountStore extends BaseStore implements IAccountStore {
  #has = this.db.prepare<[accountId: string]>('SELECT 1 FROM accounts WHERE account_id = ?');
  #byId = this.db.prepare<[accountId: string], AccountRow>('SELECT * FROM accounts WHERE account_id = ?');
  #count = this.db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM shared_accounts');
  #all = this.db.prepare<[], AccountRow>('SELECT * FROM shared_accounts');
  #idsForLink = this.db.prepare<[itemId: string], { account_id: string }>(
    'SELECT account_id FROM accounts WHERE item_id = ?',
  );
  #ofType = this.db.prepare<{ types: string; subtype: string | null }, AccountRow>(`
      SELECT * FROM shared_accounts
      WHERE type IN (SELECT value FROM json_each(:types)) AND (:subtype IS NULL OR subtype = :subtype)`);
  // A new one was added by whoever linked its bank, and is private when they said so. That stays as it is after
  // this. One deleted with whoever kept it private doesn't come back.
  #upsertSynced = this.db.prepare<Required<SyncedAccount> & { item_id: string }>(`
      INSERT INTO accounts (account_id, item_id, name, official_name, mask, type, subtype,
        balance_current, balance_available, balance_limit, iso_currency_code, institution_name, updated_at, added_at, added_by, person_id, private_from)
      SELECT :account_id, :item_id, :name, :official_name, :mask, :type, :subtype,
        :balance_current, :balance_available, :balance_limit, :iso_currency_code, :institution_name, datetime('now'), datetime('now'),
        i.linked_by, CASE WHEN i.new_accounts_private = 1 THEN i.linked_by END,
        CASE WHEN i.new_accounts_private = 1 THEN '${PRIVATE_FROM_START}' END
      FROM items i
      WHERE i.item_id = :item_id AND NOT EXISTS (SELECT 1 FROM skipped_accounts k WHERE k.account_id = :account_id)
      ON CONFLICT(account_id) DO UPDATE SET
        name = excluded.name, official_name = excluded.official_name, mask = excluded.mask,
        type = excluded.type, subtype = excluded.subtype,
        balance_current = excluded.balance_current, balance_available = excluded.balance_available,
        balance_limit = excluded.balance_limit, iso_currency_code = excluded.iso_currency_code,
        institution_name = excluded.institution_name, updated_at = excluded.updated_at`);
  #setLenderTerms = this.db.prepare<LenderTerms & { account_id: string }>(`
      UPDATE accounts SET
        interest_rate = COALESCE(:interest_rate, interest_rate), min_payment = COALESCE(:min_payment, min_payment),
        next_payment_due = COALESCE(:next_payment_due, next_payment_due), terms_source = 'plaid'
      WHERE account_id = :account_id`);
  #markMortgage = this.db.prepare<[accountId: string]>(
    "UPDATE accounts SET type = 'loan', subtype = 'mortgage' WHERE account_id = ?",
  );
  #insertManual = this.db.prepare<NewManualAccount & { account_id: string; item_id: string }>(`
      INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current, balance_available,
        iso_currency_code, interest_rate, min_payment, note, added_at, added_by, person_id, private_from)
      VALUES (:account_id, :item_id, :name, :type, :subtype, :balance_current, :balance_available,
        'USD', :interest_rate, :min_payment, :note, datetime('now'), :added_by, :person_id, :private_from)`);
  #updateManual = this.db.prepare<ManualAccountFields & { account_id: string }>(`
      UPDATE accounts SET name = :name, type = :type, subtype = :subtype, balance_current = :balance_current,
        balance_available = :balance_available, interest_rate = :interest_rate, min_payment = :min_payment,
        note = :note, updated_at = datetime('now')
      WHERE account_id = :account_id`);
  // Writes this table, so it lives here although it reads items.
  #deleteManual = this.db.prepare<[accountId: string]>(
    "DELETE FROM accounts WHERE account_id = ? AND item_id IN (SELECT item_id FROM items WHERE kind = 'manual')",
  );
  #delete = this.db.prepare<[accountId: string]>('DELETE FROM accounts WHERE account_id = ?');
  #setDebtTerms = this.db.prepare<{ account_id: string; interest_rate: number | null; min_payment: number | null }>(
    'UPDATE accounts SET interest_rate = :interest_rate, min_payment = :min_payment WHERE account_id = :account_id',
  );
  #setBalance = this.db.prepare<{ account_id: string; balance: number }>(
    "UPDATE accounts SET balance_current = :balance, updated_at = datetime('now') WHERE account_id = :account_id",
  );
  #setType = this.db.prepare<AccountTypeChange & { account_id: string }>(`
      UPDATE accounts SET type = :type, subtype = :subtype, balance_current = :balance_current,
        balance_available = :balance_available
      WHERE account_id = :account_id`);
  #setAddedAt = this.db.prepare<{ account_id: string; added_at: string }>(
    'UPDATE accounts SET added_at = :added_at WHERE account_id = :account_id',
  );
  #setPerson = this.db.prepare<{ account_id: string; person_id: number | null }>(
    'UPDATE accounts SET person_id = :person_id WHERE account_id = :account_id',
  );
  #reassign = this.db.prepare<{ from: number; to: number }>(
    'UPDATE accounts SET added_by = :to WHERE added_by = :from AND private_from IS NULL',
  );
  #setPrivate = this.db.prepare<{ account_id: string; person_id: number; private_from: string }>(
    `UPDATE accounts SET private_from = :private_from, added_by = :person_id, person_id = :person_id
      WHERE account_id = :account_id`,
  );
  #share = this.db.prepare<[accountId: string]>('UPDATE accounts SET private_from = NULL WHERE account_id = ?');
  #privateOf = this.db.prepare<[personId: number], AccountRow>(
    'SELECT * FROM accounts WHERE added_by = ? AND private_from IS NOT NULL',
  );
  #madePrivate = this.db.prepare<{ after: string; to: string }, AccountMadePrivate>(`
      SELECT COALESCE(p.name, 'Someone') AS person, a.private_from AS date
      FROM accounts a LEFT JOIN people p ON p.id = a.added_by
      WHERE a.private_from > :after AND a.private_from <= :to ORDER BY a.private_from, person`);
  #setImportColumnMap = this.db.prepare<{ account_id: string; column_map: string }>(
    'UPDATE accounts SET import_column_map = :column_map WHERE account_id = :account_id',
  );

  hasAccount(accountId: string): boolean {
    return Boolean(this.#has.get(accountId));
  }

  getAccountById(accountId: string): AccountRow | undefined {
    return this.#byId.get(accountId);
  }

  countSharedAccounts(): number {
    return this.#count.getOrThrow().n;
  }

  getSharedAccounts(): AccountRow[] {
    return this.#all.all();
  }

  getAccountIdsForLink(itemId: string): string[] {
    return this.#idsForLink.all(itemId).map((r) => r.account_id);
  }

  getSharedAccountsOfType(type: AccountType | readonly AccountType[], subtype?: string): AccountRow[] {
    const types = JSON.stringify(typeof type === 'string' ? [type] : type);
    return this.#ofType.all({ types, subtype: subtype ?? null });
  }

  upsertSyncedAccount(itemId: string, account: SyncedAccount): void {
    this.#upsertSynced.run({
      item_id: itemId,
      account_id: account.account_id,
      name: account.name,
      official_name: account.official_name,
      mask: account.mask,
      type: account.type,
      subtype: account.subtype,
      balance_current: account.balance_current,
      balance_available: account.balance_available,
      balance_limit: account.balance_limit,
      iso_currency_code: account.iso_currency_code,
      institution_name: account.institution_name ?? null,
    });
  }

  setLenderTerms(accountId: string, terms: LenderTerms): void {
    this.#setLenderTerms.run({
      account_id: accountId,
      interest_rate: terms.interest_rate,
      min_payment: terms.min_payment,
      next_payment_due: terms.next_payment_due,
    });
  }

  markAccountAsMortgage(accountId: string): void {
    this.#markMortgage.run(accountId);
  }

  insertManualAccount(accountId: string, itemId: string, account: NewManualAccount): void {
    this.#insertManual.run({
      account_id: accountId,
      item_id: itemId,
      added_by: account.added_by,
      person_id: account.person_id,
      private_from: account.private_from,
      ...manualValues(account),
    });
  }

  updateManualAccount(accountId: string, account: ManualAccountFields): void {
    this.#updateManual.run({ account_id: accountId, ...manualValues(account) });
  }

  deleteAccount(accountId: string): void {
    this.#delete.run(accountId);
  }

  deleteManualAccount(accountId: string): number {
    return Number(this.#deleteManual.run(accountId).changes);
  }

  setDebtTerms(accountId: string, interestRate: number | null, minPayment: number | null): void {
    this.#setDebtTerms.run({ account_id: accountId, interest_rate: interestRate, min_payment: minPayment });
  }

  setAccountBalance(accountId: string, balance: number): void {
    this.#setBalance.run({ account_id: accountId, balance });
  }

  setAccountType(accountId: string, change: AccountTypeChange): void {
    this.#setType.run({
      account_id: accountId,
      type: change.type,
      subtype: change.subtype,
      balance_current: change.balance_current,
      balance_available: change.balance_available,
    });
  }

  setAccountAddedAt(accountId: string, addedAt: string): void {
    this.#setAddedAt.run({ account_id: accountId, added_at: addedAt });
  }

  setAccountPerson(accountId: string, personId: number | null): void {
    this.#setPerson.run({ account_id: accountId, person_id: personId });
  }

  setAccountPrivate(accountId: string, personId: number, privateFrom: string): void {
    this.#setPrivate.run({ account_id: accountId, person_id: personId, private_from: privateFrom });
  }

  shareAccount(accountId: string): void {
    this.#share.run(accountId);
  }

  getPrivateAccountsOf(personId: number): AccountRow[] {
    return this.#privateOf.all(personId);
  }

  getAccountsMadePrivate(after: string, to: string): AccountMadePrivate[] {
    return this.#madePrivate.all({ after, to });
  }

  reassignAddedAccounts(from: number, to: number): void {
    this.#reassign.run({ from, to });
  }

  setImportColumnMap(accountId: string, columnMap: string): void {
    this.#setImportColumnMap.run({ account_id: accountId, column_map: columnMap });
  }
}

// Exactly the columns a manual account save writes.
function manualValues(account: ManualAccountFields) {
  return {
    name: account.name,
    type: account.type,
    subtype: account.subtype,
    balance_current: account.balance_current,
    balance_available: account.balance_available,
    interest_rate: account.interest_rate,
    min_payment: account.min_payment,
    note: account.note,
  };
}
