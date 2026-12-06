// Connections (items), the accounts in them, and what hangs off an account:
// brokerage holdings and activity, mortgage details and your mortgage payoff
// plan. Each kind of caller gets its own part: lookups, linking a bank, Plaid
// sync, investment sync, accounts you enter yourself, mortgages, balances the
// app keeps current for you, and demo data. Statements run inside whatever
// transaction() the caller has open, as before.
//
// Plaid access tokens: this file stores and returns items.access_token_enc
// as it is given. Encrypting and decrypting stay with the callers
// (routes/accounts.js, domains/accounts/sync.ts, domains/demo/demo.ts), which hold the key.
import type { DatabaseSync } from 'node:sqlite';
import { row, rows } from '../rows.ts';

/** 'manual' holds the accounts you enter yourself (one item for all of them). */
export type ItemKind = 'bank' | 'investments' | 'liabilities' | 'manual';

/** An items row: one connection to a bank through Plaid (or the manual item). */
export interface ItemRow {
  item_id: string;
  /** The Plaid access token, encrypted (utils/crypto.ts). '' for manual and demo items with no token. */
  access_token_enc: string;
  institution_id: string | null;
  institution_name: string | null;
  kind: ItemKind;
  /** Where /transactions/sync left off. */
  cursor: string | null;
  last_synced_at: string | null;
  last_error: string | null;
  created_at: string;
}

/** An accounts row, as SELECT * returns it. */
export interface AccountRow {
  account_id: string;
  item_id: string;
  name: string;
  official_name: string | null;
  mask: string | null;
  type: string | null;
  subtype: string | null;
  balance_current: number | null;
  balance_available: number | null;
  balance_limit: number | null;
  iso_currency_code: string | null;
  updated_at: string;
  /** APR in percent, for cards and loans. */
  interest_rate: number | null;
  min_payment: number | null;
  note: string | null;
  next_payment_due: string | null;
  /** 'plaid' when the rate and payment come from the lender. */
  terms_source: string | null;
}

/** A holdings row: one security in a brokerage account. */
export interface HoldingRow {
  account_id: string;
  security_id: string;
  ticker: string | null;
  name: string | null;
  security_type: string | null;
  quantity: number | null;
  institution_price: number | null;
  institution_value: number | null;
  cost_basis: number | null;
  iso_currency_code: string | null;
  updated_at: string;
}

/** A mortgage_details row. source 'plaid' = from the lender; 'manual' = a mortgage you added. */
export interface MortgageDetailsRow {
  account_id: string;
  source: string;
  rate_type: string | null;
  loan_type: string | null;
  escrow_balance: number | null;
  escrow_monthly: number | null;
  payment_match: string | null;
  maturity_date: string | null;
  origination_date: string | null;
  origination_principal: number | null;
  ytd_interest_paid: number | null;
  ytd_principal_paid: number | null;
  last_payment_amount: number | null;
  last_payment_date: string | null;
  past_due_amount: number | null;
  has_pmi: number | null;
  anchor_balance: number | null;
  anchor_date: string | null;
  updated_at: string;
}

/** A mortgage_plans row: extra payments you plan to make. */
export interface MortgagePlanRow {
  account_id: string;
  extra_monthly: number;
  extra_annual: number;
  /** 1-12. */
  annual_month: number;
  /** JSON: [{ month: 'YYYY-MM', amount }]. */
  one_time: string;
  updated_at: string;
}

/** A manual account with its mortgage and home details, as the app shows it. */
export type ManualAccountRow = AccountRow & {
  escrow_monthly: number | null;
  payment_match: string | null;
  balance_as_of: string | null;
  address: string | null;
  property_type: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  square_footage: number | null;
  auto_update: number | null;
  mortgage_account_id: string | null;
  estimated_at: string | null;
  value_error: string | null;
};

/** A mortgage account with its connection and details (domains/accounts/mortgage.ts). */
export type MortgageRow = AccountRow &
  Omit<MortgageDetailsRow, 'account_id' | 'updated_at'> & {
    item_kind: ItemKind;
    institution_name: string | null;
    details_updated_at: string | null;
  };

/** What Plaid sends for an account, as domains/accounts/sync.ts saves it. */
export interface SyncedAccount {
  account_id: string;
  name: string;
  official_name: string | null;
  mask: string | null;
  type: string | null;
  subtype: string | null;
  balance_current: number | null;
  balance_available: number | null;
  balance_limit: number | null;
  iso_currency_code: string | null;
}

/** A lender's mortgage facts from Plaid Liabilities (domains/accounts/mortgage.ts applyLiabilities). */
export interface PlaidMortgageDetails {
  account_id: string;
  rate_type: string | null;
  loan_type: string | null;
  escrow_balance: number | null;
  maturity_date: string | null;
  origination_date: string | null;
  origination_principal: number | null;
  ytd_interest_paid: number | null;
  ytd_principal_paid: number | null;
  last_payment_amount: number | null;
  last_payment_date: string | null;
  past_due_amount: number | null;
  has_pmi: 0 | 1 | null;
}

/** One holding from a brokerage sync, with its security's details. */
export interface SyncedHolding {
  account_id: string;
  security_id: string;
  ticker: string | null;
  name: string | null;
  security_type: string | null;
  quantity: number | null;
  institution_price: number | null;
  institution_value: number | null;
  cost_basis: number | null;
  iso_currency_code: string | null;
}

/** One buy, sell, dividend or deposit from a brokerage sync. amount: positive = cash leaving. */
export interface SyncedActivity {
  investment_transaction_id: string;
  account_id: string;
  security_id: string | null;
  ticker: string | null;
  date: string;
  name: string;
  type: string | null;
  subtype: string | null;
  quantity: number | null;
  price: number | null;
  amount: number;
  fees: number | null;
  iso_currency_code: string | null;
}

/** What a manual account save writes. */
export interface ManualAccountFields {
  name: string;
  type: string;
  subtype: string;
  balance_current: number;
  balance_available: number | null;
  interest_rate: number | null;
  min_payment: number | null;
  note: string | null;
}

/** Lookups (domains/accounts/sync.ts, routes/accounts.js, domains/accounts/manual.ts, domains/accounts/mortgage.ts, domains/insights/networth.ts). */
export interface AccountLookups {
  /** The whole row, encrypted access token included. */
  item(itemId: string): ItemRow | undefined;
  exists(accountId: string): boolean;
  byId(accountId: string): AccountRow | undefined;
  count(): number;
  /** Every account's type and balance, for net worth. */
  balances(): Pick<AccountRow, 'type' | 'subtype' | 'balance_current'>[];
  /** Every account with its connection, by institution then name (the Accounts list). */
  all(): (AccountRow & { institution_name: string | null; kind: ItemKind; manual: number })[];
  /** Every holding with its account's name, largest first. */
  holdings(): (HoldingRow & { account_name: string })[];
}

/** Linking and removing a bank (routes/accounts.js). */
export interface LinkStore {
  /** Relinking the same item replaces its token only. accessTokenEnc is already encrypted. */
  save(
    itemId: string,
    accessTokenEnc: string,
    institutionId: string | null,
    institutionName: string | null,
    kind: ItemKind,
  ): void;
  /** Linked connections (not the manual item), oldest first. */
  list(): Pick<ItemRow, 'item_id' | 'institution_name' | 'kind' | 'last_synced_at' | 'last_error' | 'created_at'>[];
  /** Its accounts and everything under them go with it (foreign keys). */
  remove(itemId: string): void;
}

/** Plaid sync of balances, connection status and liabilities (domains/accounts/sync.ts, domains/accounts/mortgage.ts applyLiabilities). */
export interface PlaidAccountSyncStore {
  /** Connections to sync: not the manual item, not demo ones. */
  syncable(): ItemRow[];
  /** Plaid's columns only: the rate, payment and note you typed in stay. */
  upsert(a: SyncedAccount, itemId: string): void;
  /** Also marks the connection synced now, with no error. */
  saveCursor(cursor: string | null, itemId: string): void;
  markSynced(itemId: string): void;
  setError(message: string, itemId: string): void;
  /** The lender's rate, minimum and due date; null leaves what's there. */
  setTerms(rate: number | null, minPayment: number | null, nextDue: string | null, accountId: string): void;
  /** Some lenders report a mortgage as a generic loan. */
  markMortgage(accountId: string): void;
  saveMortgageDetails(d: PlaidMortgageDetails): void;
}

/** Brokerage sync (domains/accounts/sync.ts). */
export interface InvestmentSyncStore {
  clearHoldings(accountId: string): void;
  insertHolding(h: SyncedHolding): void;
  /** Whether any activity was saved for this connection's accounts. */
  hasActivity(itemId: string): boolean;
  accountIds(itemId: string): { account_id: string }[];
  upsertActivity(t: SyncedActivity): void;
}

/** Accounts you enter yourself, and rates you type in for any card or loan (domains/accounts/manual.ts). */
export interface ManualAccountsStore {
  /** Makes the one item manual accounts live under, if it isn't there. */
  ensureItem(itemId: string): void;
  /** By name. */
  list(): ManualAccountRow[];
  get(accountId: string): ManualAccountRow | undefined;
  insert(accountId: string, itemId: string, a: ManualAccountFields): void;
  update(a: ManualAccountFields, accountId: string): void;
  /** Manual accounts only. Returns how many rows went (0 or 1). */
  remove(accountId: string): number;
  /** Any card or loan, linked or manual. */
  setDebtTerms(rate: number | null, minPayment: number | null, accountId: string): void;
  removeMortgageDetails(accountId: string): void;
  anchor(accountId: string): { anchor_date: string | null } | undefined;
  balance(accountId: string): { balance_current: number | null } | undefined;
}

/** Mortgages and your payoff plan (domains/accounts/mortgage.ts, domains/planning/payoff.ts). */
export interface MortgageStore {
  /** Every mortgage with its connection and details, by name. */
  all(): MortgageRow[];
  /** The balance you entered and the day, as a manual mortgage's starting point. */
  setAnchor(accountId: string, balance: number | null, date: string): void;
  ensureDetails(accountId: string): void;
  setEscrow(escrowMonthly: number | null, accountId: string): void;
  setPaymentMatch(text: string | null, accountId: string): void;
  isMortgage(accountId: string): boolean;
  plan(accountId: string): MortgagePlanRow | undefined;
  /** oneTime is the JSON list. */
  savePlan(accountId: string, extraMonthly: number, extraAnnual: number, annualMonth: number, oneTime: string): void;
  /** Plans on mortgages with a balance left, with the account's name and balance (month end, domains/budget/budget.ts). */
  activePlans(): (MortgagePlanRow & { name: string; balance_current: number | null })[];
}

/** Balances the app keeps current for you: manual mortgages from payments, homes from RentCast. */
export interface EstimatedBalanceStore {
  setBalance(balance: number, accountId: string): void;
}

/** Demo mode (domains/demo/demo.ts, index.js). */
export interface DemoAccountsStore {
  /** Removes the demo connections and everything under them. */
  clear(): void;
  any(): boolean;
  /** Whether there's any connection at all (an empty database gets demo data). */
  anyItem(): boolean;
  insertItem(itemId: string, accessTokenEnc: string, institutionName: string, kind: ItemKind): void;
  insertAccount(
    accountId: string,
    itemId: string,
    name: string,
    mask: string,
    type: string,
    subtype: string,
    balanceCurrent: number,
    balanceAvailable: number | null,
  ): void;
  setCardRate(): void;
  setStudentLoanTerms(): void;
  setMortgageTerms(nextPaymentDue: string): void;
  insertMortgageDetails(lastPaymentDate: string): void;
  insertManual(
    accountId: string,
    name: string,
    type: string,
    subtype: string,
    balanceCurrent: number,
    balanceAvailable: number | null,
    interestRate: number | null,
    minPayment: number | null,
  ): void;
  insertHolding(
    securityId: string,
    ticker: string | null,
    name: string,
    securityType: string,
    quantity: number,
    institutionPrice: number,
    institutionValue: number,
    costBasis: number | null,
  ): void;
  /** Sets the brokerage balance to what its holdings are worth. */
  matchBrokerageBalance(): void;
  insertActivity(
    id: string,
    securityId: string | null,
    ticker: string | null,
    date: string,
    name: string,
    type: string,
    subtype: string,
    quantity: number,
    price: number,
    amount: number,
  ): void;
}

const IS_MANUAL = "item_id IN (SELECT item_id FROM items WHERE kind = 'manual')";

const SELECT_MANUAL = `SELECT a.*, m.escrow_monthly, m.payment_match, m.anchor_date AS balance_as_of,
    h.address, h.property_type, h.bedrooms, h.bathrooms, h.square_footage, h.auto_update, h.mortgage_account_id, h.estimated_at, h.last_error AS value_error
  FROM accounts a LEFT JOIN mortgage_details m USING (account_id) LEFT JOIN home_values h USING (account_id)`;

export function accountsData(db: DatabaseSync) {
  const item = db.prepare('SELECT * FROM items WHERE item_id = ?');
  const exists = db.prepare('SELECT 1 FROM accounts WHERE account_id = ?');
  const byId = db.prepare('SELECT * FROM accounts WHERE account_id = ?');
  const count = db.prepare('SELECT COUNT(*) AS n FROM accounts');
  const balances = db.prepare('SELECT type, subtype, balance_current FROM accounts');
  const all = db.prepare(`
      SELECT a.*, i.institution_name, i.kind, i.kind = 'manual' AS manual FROM accounts a JOIN items i USING (item_id)
      ORDER BY i.institution_name, a.name`);
  const holdings = db.prepare(`
      SELECT h.*, a.name AS account_name FROM holdings h JOIN accounts a USING (account_id)
      ORDER BY h.institution_value DESC`);

  const linkSave = db.prepare(`
      INSERT INTO items (item_id, access_token_enc, institution_id, institution_name, kind)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(item_id) DO UPDATE SET access_token_enc = excluded.access_token_enc`);
  const linkList = db.prepare(`
      SELECT item_id, institution_name, kind, last_synced_at, last_error, created_at FROM items
      WHERE kind != 'manual' ORDER BY created_at`);
  const linkRemove = db.prepare('DELETE FROM items WHERE item_id = ?');

  const syncable = db.prepare("SELECT * FROM items WHERE kind != 'manual' AND item_id NOT LIKE 'demo-%'");
  const upsertAccount = db.prepare(`
    INSERT INTO accounts (account_id, item_id, name, official_name, mask, type, subtype,
      balance_current, balance_available, balance_limit, iso_currency_code, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(account_id) DO UPDATE SET
      name = excluded.name, official_name = excluded.official_name, mask = excluded.mask,
      type = excluded.type, subtype = excluded.subtype,
      balance_current = excluded.balance_current, balance_available = excluded.balance_available,
      balance_limit = excluded.balance_limit, iso_currency_code = excluded.iso_currency_code,
      updated_at = excluded.updated_at`);
  const saveCursor = db.prepare(
    "UPDATE items SET cursor = ?, last_synced_at = datetime('now'), last_error = NULL WHERE item_id = ?",
  );
  const markSynced = db.prepare(
    "UPDATE items SET last_synced_at = datetime('now'), last_error = NULL WHERE item_id = ?",
  );
  const setError = db.prepare('UPDATE items SET last_error = ? WHERE item_id = ?');
  const setTerms = db.prepare(`UPDATE accounts SET
      interest_rate = COALESCE(?, interest_rate), min_payment = COALESCE(?, min_payment),
      next_payment_due = COALESCE(?, next_payment_due), terms_source = 'plaid'
    WHERE account_id = ?`);
  const markMortgage = db.prepare("UPDATE accounts SET type = 'loan', subtype = 'mortgage' WHERE account_id = ?");
  const plaidDetails = db.prepare(`INSERT INTO mortgage_details (account_id, source, rate_type, loan_type,
      escrow_balance, maturity_date, origination_date, origination_principal, ytd_interest_paid,
      ytd_principal_paid, last_payment_amount, last_payment_date, past_due_amount, has_pmi, updated_at)
    VALUES (?, 'plaid', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(account_id) DO UPDATE SET source = 'plaid', rate_type = excluded.rate_type,
      loan_type = excluded.loan_type, escrow_balance = excluded.escrow_balance,
      maturity_date = excluded.maturity_date, origination_date = excluded.origination_date,
      origination_principal = excluded.origination_principal, ytd_interest_paid = excluded.ytd_interest_paid,
      ytd_principal_paid = excluded.ytd_principal_paid, last_payment_amount = excluded.last_payment_amount,
      last_payment_date = excluded.last_payment_date, past_due_amount = excluded.past_due_amount,
      has_pmi = excluded.has_pmi, updated_at = excluded.updated_at`);

  const clearHoldings = db.prepare('DELETE FROM holdings WHERE account_id = ?');
  const insertHolding = db.prepare(`
      INSERT INTO holdings (account_id, security_id, ticker, name, security_type, quantity,
        institution_price, institution_value, cost_basis, iso_currency_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const hasActivity = db.prepare(
    `SELECT 1 FROM investment_transactions t JOIN accounts a USING (account_id)
    WHERE a.item_id = ? LIMIT 1`,
  );
  const accountIds = db.prepare('SELECT account_id FROM accounts WHERE item_id = ?');
  const upsertActivity = db.prepare(`
        INSERT INTO investment_transactions (investment_transaction_id, account_id, security_id, ticker, date, name,
          type, subtype, quantity, price, amount, fees, iso_currency_code, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(investment_transaction_id) DO UPDATE SET
          account_id = excluded.account_id, security_id = excluded.security_id, ticker = excluded.ticker,
          date = excluded.date, name = excluded.name, type = excluded.type, subtype = excluded.subtype,
          quantity = excluded.quantity, price = excluded.price, amount = excluded.amount, fees = excluded.fees,
          iso_currency_code = excluded.iso_currency_code, updated_at = excluded.updated_at`);

  const manualEnsureItem = db.prepare(
    `INSERT OR IGNORE INTO items (item_id, access_token_enc, institution_name, kind)
    VALUES (?, '', 'Added by you', 'manual')`,
  );
  const manualList = db.prepare(`${SELECT_MANUAL} WHERE a.${IS_MANUAL} ORDER BY a.name`);
  const manualGet = db.prepare(`${SELECT_MANUAL} WHERE a.account_id = ? AND a.${IS_MANUAL}`);
  const manualInsert = db.prepare(
    `INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current, balance_available,
      iso_currency_code, interest_rate, min_payment, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?)`,
  );
  const manualUpdate = db.prepare(
    `UPDATE accounts SET name = ?, type = ?, subtype = ?, balance_current = ?, balance_available = ?,
      interest_rate = ?, min_payment = ?, note = ?, updated_at = datetime('now') WHERE account_id = ?`,
  );
  const manualRemove = db.prepare(`DELETE FROM accounts WHERE account_id = ? AND ${IS_MANUAL}`);
  const setDebtTerms = db.prepare('UPDATE accounts SET interest_rate = ?, min_payment = ? WHERE account_id = ?');
  const removeMortgageDetails = db.prepare('DELETE FROM mortgage_details WHERE account_id = ?');
  const anchor = db.prepare('SELECT anchor_date FROM mortgage_details WHERE account_id = ?');
  const balance = db.prepare('SELECT balance_current FROM accounts WHERE account_id = ?');

  const mortgages = db.prepare(`
    SELECT a.*, i.kind AS item_kind, i.institution_name, m.source, m.rate_type, m.loan_type, m.escrow_balance,
      m.escrow_monthly, m.payment_match, m.maturity_date, m.origination_date, m.origination_principal,
      m.ytd_interest_paid, m.ytd_principal_paid, m.last_payment_amount, m.last_payment_date,
      m.past_due_amount, m.has_pmi, m.anchor_balance, m.anchor_date, m.updated_at AS details_updated_at
    FROM accounts a JOIN items i USING (item_id) LEFT JOIN mortgage_details m USING (account_id)
    WHERE a.type = 'loan' AND a.subtype = 'mortgage'
    ORDER BY a.name`);
  const setAnchor = db.prepare(
    `INSERT INTO mortgage_details (account_id, source, anchor_balance, anchor_date, updated_at)
    VALUES (?, 'manual', ?, ?, datetime('now'))
    ON CONFLICT(account_id) DO UPDATE SET anchor_balance = excluded.anchor_balance,
      anchor_date = excluded.anchor_date, updated_at = excluded.updated_at`,
  );
  const ensureDetails = db.prepare("INSERT OR IGNORE INTO mortgage_details (account_id, source) VALUES (?, 'manual')");
  const setEscrow = db.prepare('UPDATE mortgage_details SET escrow_monthly = ? WHERE account_id = ?');
  const setPaymentMatch = db.prepare('UPDATE mortgage_details SET payment_match = ? WHERE account_id = ?');
  const isMortgage = db.prepare(
    "SELECT 1 FROM accounts WHERE account_id = ? AND type = 'loan' AND subtype = 'mortgage'",
  );
  const plan = db.prepare('SELECT * FROM mortgage_plans WHERE account_id = ?');
  const savePlan = db.prepare(
    `INSERT INTO mortgage_plans (account_id, extra_monthly, extra_annual, annual_month, one_time, updated_at)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(account_id) DO UPDATE SET extra_monthly = excluded.extra_monthly, extra_annual = excluded.extra_annual,
      annual_month = excluded.annual_month, one_time = excluded.one_time, updated_at = excluded.updated_at`,
  );
  const activePlans = db.prepare(`
    SELECT p.*, a.name, a.balance_current FROM mortgage_plans p JOIN accounts a USING (account_id)
    WHERE a.type = 'loan' AND a.subtype = 'mortgage' AND COALESCE(a.balance_current, 0) > 0`);

  const setBalance = db.prepare(
    "UPDATE accounts SET balance_current = ?, updated_at = datetime('now') WHERE account_id = ?",
  );

  const demoClear = db.prepare("DELETE FROM items WHERE item_id LIKE 'demo-%'");
  const demoAny = db.prepare("SELECT 1 FROM items WHERE item_id LIKE 'demo-%' LIMIT 1");
  const demoAnyItem = db.prepare('SELECT 1 FROM items LIMIT 1');
  const demoItem = db.prepare(`INSERT INTO items (item_id, access_token_enc, institution_name, kind, last_synced_at)
      VALUES (?, ?, ?, ?, datetime('now'))`);
  const demoAccount =
    db.prepare(`INSERT INTO accounts (account_id, item_id, name, mask, type, subtype, balance_current, balance_available)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const demoCardRate = db.prepare("UPDATE accounts SET interest_rate = 24.99 WHERE account_id = 'demo-credit'");
  const demoStudentTerms = db.prepare(
    "UPDATE accounts SET interest_rate = 5.5, min_payment = 210 WHERE account_id = 'demo-student'",
  );
  const demoMortgageTerms = db.prepare(
    `UPDATE accounts SET interest_rate = 5.875, min_payment = 1650, terms_source = 'plaid',
      next_payment_due = ? WHERE account_id = 'demo-mortgage'`,
  );
  const demoMortgageDetails = db.prepare(
    `INSERT INTO mortgage_details (account_id, source, rate_type, loan_type, escrow_balance, maturity_date,
        origination_date, origination_principal, ytd_interest_paid, ytd_principal_paid, last_payment_amount,
        last_payment_date, past_due_amount, has_pmi)
      VALUES ('demo-mortgage', 'plaid', 'fixed', 'conventional', 2140.18, '2053-04-01', '2023-04-01', 255000,
        13120.4, 2980.6, 1650, ?, 0, 0)`,
  );
  const demoManual = db.prepare(`INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current,
      balance_available, interest_rate, min_payment) VALUES (?, 'demo-manual', ?, ?, ?, ?, ?, ?, ?)`);
  const demoHolding = db.prepare(`INSERT INTO holdings (account_id, security_id, ticker, name, security_type, quantity,
      institution_price, institution_value, cost_basis) VALUES ('demo-invest', ?, ?, ?, ?, ?, ?, ?, ?)`);
  const demoMatchBalance = db.prepare(
    `UPDATE accounts SET balance_current = (SELECT ROUND(SUM(institution_value), 2) FROM holdings
      WHERE account_id = 'demo-invest') WHERE account_id = 'demo-invest'`,
  );
  const demoActivity =
    db.prepare(`INSERT INTO investment_transactions (investment_transaction_id, account_id, security_id, ticker,
      date, name, type, subtype, quantity, price, amount) VALUES (?, 'demo-invest', ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  return {
    read: {
      item: (itemId) => row<ItemRow>(item.get(itemId)),
      exists: (accountId) => Boolean(exists.get(accountId)),
      byId: (accountId) => row<AccountRow>(byId.get(accountId)),
      count: () => count.get().n as number,
      balances: () => rows<Pick<AccountRow, 'type' | 'subtype' | 'balance_current'>>(balances.all()),
      all: () => rows<AccountRow & { institution_name: string | null; kind: ItemKind; manual: number }>(all.all()),
      holdings: () => rows<HoldingRow & { account_name: string }>(holdings.all()),
    },
    link: {
      save(itemId, accessTokenEnc, institutionId, institutionName, kind) {
        linkSave.run(itemId, accessTokenEnc, institutionId, institutionName, kind);
      },
      list: () =>
        rows<Pick<ItemRow, 'item_id' | 'institution_name' | 'kind' | 'last_synced_at' | 'last_error' | 'created_at'>>(
          linkList.all(),
        ),
      remove: (itemId) => void linkRemove.run(itemId),
    },
    sync: {
      syncable: () => rows<ItemRow>(syncable.all()),
      upsert(a, itemId) {
        upsertAccount.run(
          a.account_id,
          itemId,
          a.name,
          a.official_name,
          a.mask,
          a.type,
          a.subtype,
          a.balance_current,
          a.balance_available,
          a.balance_limit,
          a.iso_currency_code,
        );
      },
      saveCursor: (cursor, itemId) => void saveCursor.run(cursor, itemId),
      markSynced: (itemId) => void markSynced.run(itemId),
      setError: (message, itemId) => void setError.run(message, itemId),
      setTerms: (rate, minPayment, nextDue, accountId) => void setTerms.run(rate, minPayment, nextDue, accountId),
      markMortgage: (accountId) => void markMortgage.run(accountId),
      saveMortgageDetails(d) {
        plaidDetails.run(
          d.account_id,
          d.rate_type,
          d.loan_type,
          d.escrow_balance,
          d.maturity_date,
          d.origination_date,
          d.origination_principal,
          d.ytd_interest_paid,
          d.ytd_principal_paid,
          d.last_payment_amount,
          d.last_payment_date,
          d.past_due_amount,
          d.has_pmi,
        );
      },
    },
    investments: {
      clearHoldings: (accountId) => void clearHoldings.run(accountId),
      insertHolding(h) {
        insertHolding.run(
          h.account_id,
          h.security_id,
          h.ticker,
          h.name,
          h.security_type,
          h.quantity,
          h.institution_price,
          h.institution_value,
          h.cost_basis,
          h.iso_currency_code,
        );
      },
      hasActivity: (itemId) => Boolean(hasActivity.get(itemId)),
      accountIds: (itemId) => rows<{ account_id: string }>(accountIds.all(itemId)),
      upsertActivity(t) {
        upsertActivity.run(
          t.investment_transaction_id,
          t.account_id,
          t.security_id,
          t.ticker,
          t.date,
          t.name,
          t.type,
          t.subtype,
          t.quantity,
          t.price,
          t.amount,
          t.fees,
          t.iso_currency_code,
        );
      },
    },
    manual: {
      ensureItem: (itemId) => void manualEnsureItem.run(itemId),
      list: () => rows<ManualAccountRow>(manualList.all()),
      get: (accountId) => row<ManualAccountRow>(manualGet.get(accountId)),
      insert(accountId, itemId, a) {
        manualInsert.run(
          accountId,
          itemId,
          a.name,
          a.type,
          a.subtype,
          a.balance_current,
          a.balance_available,
          a.interest_rate,
          a.min_payment,
          a.note,
        );
      },
      update(a, accountId) {
        manualUpdate.run(
          a.name,
          a.type,
          a.subtype,
          a.balance_current,
          a.balance_available,
          a.interest_rate,
          a.min_payment,
          a.note,
          accountId,
        );
      },
      remove: (accountId) => Number(manualRemove.run(accountId).changes),
      setDebtTerms: (rate, minPayment, accountId) => void setDebtTerms.run(rate, minPayment, accountId),
      removeMortgageDetails: (accountId) => void removeMortgageDetails.run(accountId),
      anchor: (accountId) => row<{ anchor_date: string | null }>(anchor.get(accountId)),
      balance: (accountId) => row<{ balance_current: number | null }>(balance.get(accountId)),
    },
    mortgage: {
      all: () => rows<MortgageRow>(mortgages.all()),
      setAnchor: (accountId, balance, date) => void setAnchor.run(accountId, balance, date),
      ensureDetails: (accountId) => void ensureDetails.run(accountId),
      setEscrow: (escrowMonthly, accountId) => void setEscrow.run(escrowMonthly, accountId),
      setPaymentMatch: (text, accountId) => void setPaymentMatch.run(text, accountId),
      isMortgage: (accountId) => Boolean(isMortgage.get(accountId)),
      plan: (accountId) => row<MortgagePlanRow>(plan.get(accountId)),
      savePlan(accountId, extraMonthly, extraAnnual, annualMonth, oneTime) {
        savePlan.run(accountId, extraMonthly, extraAnnual, annualMonth, oneTime);
      },
      activePlans: () => rows<MortgagePlanRow & { name: string; balance_current: number | null }>(activePlans.all()),
    },
    estimates: {
      setBalance: (balance, accountId) => void setBalance.run(balance, accountId),
    },
    demo: {
      clear: () => void demoClear.run(),
      any: () => Boolean(demoAny.get()),
      anyItem: () => Boolean(demoAnyItem.get()),
      insertItem(itemId, accessTokenEnc, institutionName, kind) {
        demoItem.run(itemId, accessTokenEnc, institutionName, kind);
      },
      insertAccount(accountId, itemId, name, mask, type, subtype, balanceCurrent, balanceAvailable) {
        demoAccount.run(accountId, itemId, name, mask, type, subtype, balanceCurrent, balanceAvailable);
      },
      setCardRate: () => void demoCardRate.run(),
      setStudentLoanTerms: () => void demoStudentTerms.run(),
      setMortgageTerms: (nextPaymentDue) => void demoMortgageTerms.run(nextPaymentDue),
      insertMortgageDetails: (lastPaymentDate) => void demoMortgageDetails.run(lastPaymentDate),
      insertManual(accountId, name, type, subtype, balanceCurrent, balanceAvailable, interestRate, minPayment) {
        demoManual.run(accountId, name, type, subtype, balanceCurrent, balanceAvailable, interestRate, minPayment);
      },
      insertHolding(securityId, ticker, name, securityType, quantity, institutionPrice, institutionValue, costBasis) {
        demoHolding.run(
          securityId,
          ticker,
          name,
          securityType,
          quantity,
          institutionPrice,
          institutionValue,
          costBasis,
        );
      },
      matchBrokerageBalance: () => void demoMatchBalance.run(),
      insertActivity(id, securityId, ticker, date, name, type, subtype, quantity, price, amount) {
        demoActivity.run(id, securityId, ticker, date, name, type, subtype, quantity, price, amount);
      },
    },
  } satisfies {
    read: AccountLookups;
    link: LinkStore;
    sync: PlaidAccountSyncStore;
    investments: InvestmentSyncStore;
    manual: ManualAccountsStore;
    mortgage: MortgageStore;
    estimates: EstimatedBalanceStore;
    demo: DemoAccountsStore;
  };
}
