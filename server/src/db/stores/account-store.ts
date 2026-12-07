// The accounts table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IAccountStore } from '../interfaces/account-store.ts';
import type { AccountRow, AccountType, SyncedAccount, LenderTerms, ManualAccountFields } from '../types/account.ts';
import { row, rows } from '../rows.ts';

export class AccountStore implements IAccountStore {
  #has: StatementSync;
  #byId: StatementSync;
  #count: StatementSync;
  #all: StatementSync;
  #idsForLink: StatementSync;
  #ofType: StatementSync;
  #upsertSynced: StatementSync;
  #setLenderTerms: StatementSync;
  #markMortgage: StatementSync;
  #insertManual: StatementSync;
  #updateManual: StatementSync;
  #deleteManual: StatementSync;
  #setDebtTerms: StatementSync;
  #setBalance: StatementSync;

  constructor(db: DatabaseSync) {
    this.#has = db.prepare('SELECT 1 FROM accounts WHERE account_id = ?');
    this.#byId = db.prepare('SELECT * FROM accounts WHERE account_id = ?');
    this.#count = db.prepare('SELECT COUNT(*) AS n FROM accounts');
    this.#all = db.prepare('SELECT * FROM accounts');
    this.#idsForLink = db.prepare('SELECT account_id FROM accounts WHERE item_id = ?');
    this.#ofType = db.prepare(`
      SELECT * FROM accounts
      WHERE type IN (SELECT value FROM json_each(:types)) AND (:subtype IS NULL OR subtype = :subtype)
      ORDER BY name, account_id`);
    this.#upsertSynced = db.prepare(`
      INSERT INTO accounts (account_id, item_id, name, official_name, mask, type, subtype,
        balance_current, balance_available, balance_limit, iso_currency_code, updated_at)
      VALUES (:account_id, :item_id, :name, :official_name, :mask, :type, :subtype,
        :balance_current, :balance_available, :balance_limit, :iso_currency_code, datetime('now'))
      ON CONFLICT(account_id) DO UPDATE SET
        name = excluded.name, official_name = excluded.official_name, mask = excluded.mask,
        type = excluded.type, subtype = excluded.subtype,
        balance_current = excluded.balance_current, balance_available = excluded.balance_available,
        balance_limit = excluded.balance_limit, iso_currency_code = excluded.iso_currency_code,
        updated_at = excluded.updated_at`);
    this.#setLenderTerms = db.prepare(`
      UPDATE accounts SET
        interest_rate = COALESCE(:interest_rate, interest_rate), min_payment = COALESCE(:min_payment, min_payment),
        next_payment_due = COALESCE(:next_payment_due, next_payment_due), terms_source = 'plaid'
      WHERE account_id = :account_id`);
    this.#markMortgage = db.prepare("UPDATE accounts SET type = 'loan', subtype = 'mortgage' WHERE account_id = ?");
    this.#insertManual = db.prepare(`
      INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current, balance_available,
        iso_currency_code, interest_rate, min_payment, note)
      VALUES (:account_id, :item_id, :name, :type, :subtype, :balance_current, :balance_available,
        'USD', :interest_rate, :min_payment, :note)`);
    this.#updateManual = db.prepare(`
      UPDATE accounts SET name = :name, type = :type, subtype = :subtype, balance_current = :balance_current,
        balance_available = :balance_available, interest_rate = :interest_rate, min_payment = :min_payment,
        note = :note, updated_at = datetime('now')
      WHERE account_id = :account_id`);
    // Writes this table, so it lives here although it reads items.
    this.#deleteManual = db.prepare(
      "DELETE FROM accounts WHERE account_id = ? AND item_id IN (SELECT item_id FROM items WHERE kind = 'manual')",
    );
    this.#setDebtTerms = db.prepare(
      'UPDATE accounts SET interest_rate = :interest_rate, min_payment = :min_payment WHERE account_id = :account_id',
    );
    this.#setBalance = db.prepare(
      "UPDATE accounts SET balance_current = :balance, updated_at = datetime('now') WHERE account_id = :account_id",
    );
  }

  hasAccount(accountId: string): boolean {
    return Boolean(this.#has.get(accountId));
  }

  getAccountById(accountId: string): AccountRow | undefined {
    return row<AccountRow>(this.#byId.get(accountId));
  }

  countAccounts(): number {
    return this.#count.get().n as number;
  }

  getAllAccounts(): AccountRow[] {
    return rows<AccountRow>(this.#all.all());
  }

  getAccountIdsForLink(itemId: string): string[] {
    return this.#idsForLink.all(itemId).map((r) => r.account_id as string);
  }

  getAccountsOfType(type: AccountType | readonly AccountType[], subtype?: string): AccountRow[] {
    const types = JSON.stringify(typeof type === 'string' ? [type] : type);
    return rows<AccountRow>(this.#ofType.all({ types, subtype: subtype ?? null }));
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
