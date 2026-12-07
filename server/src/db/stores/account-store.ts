// The accounts table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { IAccountStore } from '../interfaces/account-store.ts';
import type { AccountRow, AccountType, SyncedAccount, LenderTerms, ManualAccountFields } from '../types/account.ts';
import { Statement } from '../statement.ts';

export class AccountStore implements IAccountStore {
  #has: Statement<[accountId: string]>;
  #byId: Statement<[accountId: string], AccountRow>;
  #count: Statement<[], { n: number }>;
  #all: Statement<[], AccountRow>;
  #idsForLink: Statement<[itemId: string], { account_id: string }>;
  #ofType: Statement<{ types: string; subtype: string | null }, AccountRow>;
  #upsertSynced: Statement<SyncedAccount & { item_id: string }>;
  #setLenderTerms: Statement<LenderTerms & { account_id: string }>;
  #markMortgage: Statement<[accountId: string]>;
  #insertManual: Statement<ManualAccountFields & { account_id: string; item_id: string }>;
  #updateManual: Statement<ManualAccountFields & { account_id: string }>;
  #deleteManual: Statement<[accountId: string]>;
  #setDebtTerms: Statement<{ account_id: string; interest_rate: number | null; min_payment: number | null }>;
  #setBalance: Statement<{ account_id: string; balance: number }>;

  constructor(db: DatabaseSync) {
    this.#has = new Statement(db, 'SELECT 1 FROM accounts WHERE account_id = ?');
    this.#byId = new Statement(db, 'SELECT * FROM accounts WHERE account_id = ?');
    this.#count = new Statement(db, 'SELECT COUNT(*) AS n FROM accounts');
    this.#all = new Statement(db, 'SELECT * FROM accounts');
    this.#idsForLink = new Statement(db, 'SELECT account_id FROM accounts WHERE item_id = ?');
    this.#ofType = new Statement(
      db,
      `
      SELECT * FROM accounts
      WHERE type IN (SELECT value FROM json_each(:types)) AND (:subtype IS NULL OR subtype = :subtype)`,
    );
    this.#upsertSynced = new Statement(
      db,
      `
      INSERT INTO accounts (account_id, item_id, name, official_name, mask, type, subtype,
        balance_current, balance_available, balance_limit, iso_currency_code, updated_at)
      VALUES (:account_id, :item_id, :name, :official_name, :mask, :type, :subtype,
        :balance_current, :balance_available, :balance_limit, :iso_currency_code, datetime('now'))
      ON CONFLICT(account_id) DO UPDATE SET
        name = excluded.name, official_name = excluded.official_name, mask = excluded.mask,
        type = excluded.type, subtype = excluded.subtype,
        balance_current = excluded.balance_current, balance_available = excluded.balance_available,
        balance_limit = excluded.balance_limit, iso_currency_code = excluded.iso_currency_code,
        updated_at = excluded.updated_at`,
    );
    this.#setLenderTerms = new Statement(
      db,
      `
      UPDATE accounts SET
        interest_rate = COALESCE(:interest_rate, interest_rate), min_payment = COALESCE(:min_payment, min_payment),
        next_payment_due = COALESCE(:next_payment_due, next_payment_due), terms_source = 'plaid'
      WHERE account_id = :account_id`,
    );
    this.#markMortgage = new Statement(
      db,
      "UPDATE accounts SET type = 'loan', subtype = 'mortgage' WHERE account_id = ?",
    );
    this.#insertManual = new Statement(
      db,
      `
      INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current, balance_available,
        iso_currency_code, interest_rate, min_payment, note)
      VALUES (:account_id, :item_id, :name, :type, :subtype, :balance_current, :balance_available,
        'USD', :interest_rate, :min_payment, :note)`,
    );
    this.#updateManual = new Statement(
      db,
      `
      UPDATE accounts SET name = :name, type = :type, subtype = :subtype, balance_current = :balance_current,
        balance_available = :balance_available, interest_rate = :interest_rate, min_payment = :min_payment,
        note = :note, updated_at = datetime('now')
      WHERE account_id = :account_id`,
    );
    // Writes this table, so it lives here although it reads items.
    this.#deleteManual = new Statement(
      db,
      "DELETE FROM accounts WHERE account_id = ? AND item_id IN (SELECT item_id FROM items WHERE kind = 'manual')",
    );
    this.#setDebtTerms = new Statement(
      db,
      'UPDATE accounts SET interest_rate = :interest_rate, min_payment = :min_payment WHERE account_id = :account_id',
    );
    this.#setBalance = new Statement(
      db,
      "UPDATE accounts SET balance_current = :balance, updated_at = datetime('now') WHERE account_id = :account_id",
    );
  }

  hasAccount(accountId: string): boolean {
    return Boolean(this.#has.get(accountId));
  }

  getAccountById(accountId: string): AccountRow | undefined {
    return this.#byId.get(accountId);
  }

  countAccounts(): number {
    return this.#count.get().n;
  }

  getAllAccounts(): AccountRow[] {
    return this.#all.all();
  }

  getAccountIdsForLink(itemId: string): string[] {
    return this.#idsForLink.all(itemId).map((r) => r.account_id);
  }

  getAccountsOfType(type: AccountType | readonly AccountType[], subtype?: string): AccountRow[] {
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

  insertManualAccount(accountId: string, itemId: string, account: ManualAccountFields): void {
    this.#insertManual.run({ account_id: accountId, item_id: itemId, ...manualValues(account) });
  }

  updateManualAccount(accountId: string, account: ManualAccountFields): void {
    this.#updateManual.run({ account_id: accountId, ...manualValues(account) });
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
