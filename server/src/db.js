import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { seedDefaults } from './categories.js';

const SCHEMA = `
-- kind: 'expense' counts toward spending, 'income' toward income,
-- 'transfer' is ignored (moving money between your own accounts).
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense', 'income', 'transfer')),
  monthly_budget REAL NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- "If the merchant or description contains <pattern>, use <category>".
CREATE TABLE IF NOT EXISTS rules (
  id INTEGER PRIMARY KEY,
  pattern TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A budget for one category in one month, overriding monthly_budget.
CREATE TABLE IF NOT EXISTS month_budgets (
  month TEXT NOT NULL,            -- 'YYYY-MM'
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  amount REAL NOT NULL,
  PRIMARY KEY (month, category_id)
);

CREATE TABLE IF NOT EXISTS goals (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  target_amount REAL,             -- NULL for the emergency fund = work it out from spending
  saved_amount REAL NOT NULL DEFAULT 0,
  target_date TEXT,               -- 'YYYY-MM-DD', optional
  is_emergency_fund INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- What you decided to do with a month's leftover money.
CREATE TABLE IF NOT EXISTS allocations (
  id INTEGER PRIMARY KEY,
  month TEXT NOT NULL,
  type TEXT NOT NULL,             -- 'goal' | 'raise_budget' | 'debt' | 'invest' | 'savings'
  target_id INTEGER,              -- goal id, category id, or account id for debt
  label TEXT NOT NULL,
  amount REAL NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- One row per day: what you own minus what you owe.
CREATE TABLE IF NOT EXISTS net_worth_snapshots (
  date TEXT PRIMARY KEY,          -- 'YYYY-MM-DD'
  cash REAL NOT NULL,
  investments REAL NOT NULL,
  other_assets REAL NOT NULL,
  liabilities REAL NOT NULL,
  net_worth REAL NOT NULL
);

-- Alerts shown in the app (and pushed to the phone). key stops duplicates.
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,             -- 'budget' | 'large' | 'price' | 'digest'
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data TEXT,                      -- JSON, e.g. the full weekly digest
  url TEXT,                       -- where tapping it goes in the app
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  subscription TEXT NOT NULL,     -- JSON from PushManager.subscribe()
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Face ID / Touch ID keys (WebAuthn passkeys) that can unlock the app.
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY,            -- credential ID, base64url
  public_key TEXT NOT NULL,       -- COSE public key, base64url
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT,                -- JSON array
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT
);

-- Sessions handed out after a Face ID unlock or a passcode sign-in. Only a
-- hash of the token is stored. Times are milliseconds since 1970.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  passkey_id TEXT REFERENCES passkeys(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  item_id TEXT PRIMARY KEY,
  access_token_enc TEXT NOT NULL,
  institution_id TEXT,
  institution_name TEXT,
  kind TEXT NOT NULL DEFAULT 'bank',          -- 'bank', 'investments', 'liabilities' or 'manual' (balances you enter)
  cursor TEXT,                                -- transactions/sync cursor
  last_synced_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS accounts (
  account_id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items(item_id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  official_name TEXT,
  mask TEXT,
  type TEXT,
  subtype TEXT,
  balance_current REAL,
  balance_available REAL,
  balance_limit REAL,
  iso_currency_code TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- amount follows Plaid's convention: positive = money leaving the account.
CREATE TABLE IF NOT EXISTS transactions (
  transaction_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  authorized_date TEXT,
  name TEXT NOT NULL,
  merchant_name TEXT,
  amount REAL NOT NULL,
  iso_currency_code TEXT,
  pending INTEGER NOT NULL DEFAULT 0,
  plaid_category_primary TEXT,
  plaid_category_detailed TEXT,
  plaid_category_confidence TEXT,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  category_source TEXT,         -- 'plaid' | 'rule' | 'user'
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);
CREATE INDEX IF NOT EXISTS idx_transactions_account ON transactions(account_id);

CREATE TABLE IF NOT EXISTS holdings (
  account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  security_id TEXT NOT NULL,
  ticker TEXT,
  name TEXT,
  security_type TEXT,
  quantity REAL,
  institution_price REAL,
  institution_value REAL,
  cost_basis REAL,
  iso_currency_code TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (account_id, security_id)
);

-- Buys, sells, dividends and deposits at a brokerage (Plaid Investments).
-- amount follows Plaid: positive = cash leaving the account (a buy), negative = cash coming in.
CREATE TABLE IF NOT EXISTS investment_transactions (
  investment_transaction_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  security_id TEXT,
  ticker TEXT,
  date TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT,                    -- 'buy' | 'sell' | 'cash' | 'fee' | 'transfer' | 'cancel'
  subtype TEXT,                 -- 'dividend', 'deposit', 'buy', ...
  quantity REAL,
  price REAL,
  amount REAL NOT NULL,
  fees REAL,
  iso_currency_code TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_inv_txn_date ON investment_transactions(date);
-- Extra mortgage facts. source 'plaid' = from the lender through Plaid
-- Liabilities; 'manual' = a mortgage you added, kept current from payments.
CREATE TABLE IF NOT EXISTS mortgage_details (
  account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'manual',
  rate_type TEXT,                 -- 'fixed' | 'variable'
  loan_type TEXT,                 -- e.g. 'conventional'
  escrow_balance REAL,
  escrow_monthly REAL,            -- manual: part of each payment that goes to escrow
  payment_match TEXT,             -- manual: text the payment shows up with, e.g. 'ROCKET'
  maturity_date TEXT,
  origination_date TEXT,
  origination_principal REAL,
  ytd_interest_paid REAL,
  ytd_principal_paid REAL,
  last_payment_amount REAL,
  last_payment_date TEXT,
  past_due_amount REAL,
  has_pmi INTEGER,
  anchor_balance REAL,            -- manual: the balance you last entered...
  anchor_date TEXT,               -- ...and the day you entered it
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A home you own (a manual 'property' account): its address, and the last
-- value estimate from RentCast. The value itself is the account's balance.
CREATE TABLE IF NOT EXISTS home_values (
  account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
  address TEXT,                   -- 'Street, City, State ZIP'
  property_type TEXT,             -- RentCast type, e.g. 'Single Family'
  auto_update INTEGER NOT NULL DEFAULT 0,
  mortgage_account_id TEXT,       -- the mortgage on this home, for equity
  estimate_low REAL,
  estimate_high REAL,
  estimated_at TEXT,              -- day of the last good estimate
  last_attempt_at TEXT,           -- day of the last try, good or not
  last_error TEXT
);

-- Your own tax tags for transactions (see taxes.js). 'none' = not tax-related,
-- even if the app guessed it was. No row = the app's guess.
CREATE TABLE IF NOT EXISTS tax_tags (
  transaction_id TEXT PRIMARY KEY REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Receipt photos for a transaction (see receipts.js). Stored in the database
-- so they sit in the data volume and are included in backups.
CREATE TABLE IF NOT EXISTS receipts (
  id INTEGER PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_receipts_txn ON receipts(transaction_id);

-- One transaction split across several categories (a Target run that's part
-- groceries, part household). The amounts add up to the transaction's amount
-- and follow its sign. A transaction with splits counts toward each split's
-- category instead of its own; see the transaction_lines view.
CREATE TABLE IF NOT EXISTS transaction_splits (
  id INTEGER PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  amount REAL NOT NULL,
  note TEXT,
  tax_tag TEXT,                 -- like tax_tags.tag, for this part only; NULL = the transaction's tag
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_splits_txn ON transaction_splits(transaction_id);

-- Your mortgage payoff plan: extra payments on top of the regular one.
CREATE TABLE IF NOT EXISTS mortgage_plans (
  account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
  extra_monthly REAL NOT NULL DEFAULT 0,
  extra_annual REAL NOT NULL DEFAULT 0,
  annual_month INTEGER NOT NULL DEFAULT 12,  -- 1-12, when the yearly extra goes in
  one_time TEXT NOT NULL DEFAULT '[]',       -- JSON: [{ month: 'YYYY-MM', amount }]
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Sinking funds (see funds.js): money set aside each month for a known cost.
-- parent_id makes a fund a group inside another fund (one level deep).
CREATE TABLE IF NOT EXISTS funds (
  id INTEGER PRIMARY KEY,
  parent_id INTEGER REFERENCES funds(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  emoji TEXT,
  target_amount REAL,             -- what it needs by the due date
  due_date TEXT,                  -- 'YYYY-MM-DD': first (or only) due date
  repeat_months INTEGER NOT NULL DEFAULT 0,  -- 0 = once, 12 = every year...
  monthly_amount REAL,            -- a fixed monthly set-aside instead of working it out
  starting_balance REAL NOT NULL DEFAULT 0,  -- already set aside when you added it
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Money put into (or taken out of) a fund. allocation_id = from a month-end
-- plan; undoing that month deletes it.
CREATE TABLE IF NOT EXISTS fund_contributions (
  id INTEGER PRIMARY KEY,
  fund_id INTEGER NOT NULL REFERENCES funds(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  amount REAL NOT NULL,
  note TEXT,
  allocation_id INTEGER REFERENCES allocations(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_fund_contrib_fund ON fund_contributions(fund_id);

-- RentCast requests made each month ('YYYY-MM'), for the hard monthly cap.
CREATE TABLE IF NOT EXISTS rentcast_usage (
  month TEXT PRIMARY KEY,
  requests INTEGER NOT NULL DEFAULT 0
);
`;

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  migrate(db);
  runMigrations(db);
  createViews(db);
  seedDefaults(db);
  return db;
}

// Columns added after the first release. CREATE TABLE IF NOT EXISTS won't add
// them to an existing database, so add any that are missing.
const ADDED_COLUMNS = {
  sessions: {
    lasting: 'INTEGER NOT NULL DEFAULT 0', // 1: a passcode sign-in the device keeps (longer limits)
    passcode_mark: 'TEXT', // passcode sessions: which passcode signed in (see passkeys.js)
  },
  accounts: {
    interest_rate: 'REAL', // APR in percent, for cards and loans (you enter it)
    min_payment: 'REAL', // minimum monthly payment, for cards and loans
    note: 'TEXT', // manual accounts: anything you want to remember
    next_payment_due: 'TEXT', // cards and loans, from Plaid Liabilities
    terms_source: 'TEXT', // 'plaid' when the rate and payment come from the lender
  },
  rules: {
    starts_on: 'TEXT', // 'YYYY-MM-DD': only sort transactions from this day on (NULL = past ones too)
    min_amount: 'REAL', // optional: only amounts at least this big (ignoring sign)
    max_amount: 'REAL', // optional: only amounts at most this big
    fund_id: 'INTEGER', // optional: matching spending draws from this sinking fund
  },
  transactions: {
    fund_id: 'INTEGER', // the sinking fund this was paid from (see funds.js)
    fund_source: 'TEXT', // 'rule' | 'user' (NULL = no fund)
  },
  transaction_splits: {
    fund_id: 'INTEGER', // the sinking fund this part was paid from
  },
  home_values: {
    bedrooms: 'REAL', // your home's details, sent with each value estimate
    bathrooms: 'REAL',
    square_footage: 'REAL',
    rentcast_facts: 'TEXT', // JSON: the beds, baths, size etc. RentCast used last time
    comparables: 'INTEGER', // how many nearby sales it compared against
  },
};

function migrate(db) {
  for (const [table, columns] of Object.entries(ADDED_COLUMNS)) {
    const have = new Set(
      db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map((c) => c.name),
    );
    for (const [name, type] of Object.entries(columns)) {
      if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    }
  }
}

// Numbered schema changes that adding a column can't do (constraints,
// indexes, renames, backfills). The database's PRAGMA user_version says how
// many have run. Each runs in a transaction with foreign keys off, as SQLite
// needs for rebuilding a table, and the rebuilt tables are checked before it
// commits. Add new ones at the end; never change or reorder old ones.
export const MIGRATIONS = [
  // 1: fund_id points at funds, so deleting a fund clears it everywhere (#56).
  (db) => {
    for (const table of ['transactions', 'transaction_splits', 'rules']) {
      // Anything pointing at a fund that's gone would fail the new constraint.
      db.exec(`UPDATE ${table} SET fund_id = NULL WHERE fund_id IS NOT NULL AND fund_id NOT IN (SELECT id FROM funds)`);
      rebuildTable(db, table, (sql) =>
        sql.replace(/\bfund_id INTEGER\b(?! REFERENCES)/, 'fund_id INTEGER REFERENCES funds(id) ON DELETE SET NULL'),
      );
    }
  },
];

export function schemaVersion(db) {
  return db.prepare('PRAGMA user_version').get().user_version;
}

function runMigrations(db) {
  const start = schemaVersion(db);
  if (start >= MIGRATIONS.length) return;
  for (let version = start; version < MIGRATIONS.length; version++) {
    db.exec('PRAGMA foreign_keys = OFF'); // has no effect inside a transaction
    try {
      transaction(db, () => {
        // Links that were already broken aren't this update's doing, so only new ones stop it.
        const before = new Set(brokenLinks(db));
        MIGRATIONS[version](db);
        const broken = brokenLinks(db).filter((link) => !before.has(link));
        if (broken.length) {
          throw new Error(`Database update ${version + 1} would break ${broken.length} links, first in ${broken[0]}`);
        }
        db.exec(`PRAGMA user_version = ${version + 1}`);
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
  }
}

function brokenLinks(db) {
  return db
    .prepare('PRAGMA foreign_key_check')
    .all()
    .map((r) => `${r.table} row ${r.rowid} -> ${r.parent}`);
}

// SQLite's way to change a table's definition: make the new table, copy the
// rows, swap it in and put its indexes back. Call it from a migration.
export function rebuildTable(db, table, changeSql) {
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  const next = changeSql(sql);
  if (next === sql) return;
  const indexes = db
    .prepare("SELECT sql FROM sqlite_master WHERE type IN ('index', 'trigger') AND tbl_name = ? AND sql IS NOT NULL")
    .all(table)
    .map((r) => r.sql);
  // The view would block the rename; openDatabase makes it again (createViews).
  db.exec('DROP VIEW IF EXISTS transaction_lines');
  const temp = `${table}__new`;
  const cols = db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((c) => c.name)
    .join(', ');
  db.exec(next.replace(/^CREATE TABLE\s+("?)\w+\1/i, `CREATE TABLE ${temp}`));
  db.exec(`INSERT INTO ${temp} (${cols}) SELECT ${cols} FROM ${table}`);
  db.exec(`DROP TABLE ${table}`);
  db.exec(`ALTER TABLE ${temp} RENAME TO ${table}`);
  for (const create of indexes) db.exec(create);
}

// Spending as it should be counted by category: one row per transaction, or
// one row per split for a split transaction (amount and category from the
// split, fund_id too). Budgets, trends, reports and the tax helper read this instead of
// transactions. Rebuilt on every start so it picks up schema changes.
const LINE_COLUMNS = [
  'transaction_id',
  'account_id',
  'date',
  'authorized_date',
  'name',
  'merchant_name',
  'iso_currency_code',
  'pending',
  'plaid_category_primary',
  'plaid_category_detailed',
  'plaid_category_confidence',
  'updated_at',
];

function createViews(db) {
  const cols = LINE_COLUMNS.map((c) => `t.${c}`).join(', ');
  db.exec(`DROP VIEW IF EXISTS transaction_lines;
    CREATE VIEW transaction_lines AS
      SELECT ${cols}, t.amount, t.category_id, t.category_source, t.fund_id,
        NULL AS split_id, NULL AS split_note, NULL AS split_tax_tag, t.amount AS total_amount
      FROM transactions t
      WHERE NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id)
      UNION ALL
      SELECT ${cols}, s.amount, s.category_id, 'split', s.fund_id,
        s.id, s.note, s.tax_tag, t.amount
      FROM transactions t JOIN transaction_splits s ON s.transaction_id = t.transaction_id;`);
}

// Runs fn's writes all together or not at all. fn must be synchronous. Calls
// can nest: an inner one becomes a savepoint inside the outer transaction.
const depth = new WeakMap();
export function transaction(db, fn) {
  const level = depth.get(db) ?? 0;
  const name = `sp${level}`;
  db.exec(level === 0 ? 'BEGIN' : `SAVEPOINT ${name}`);
  depth.set(db, level + 1);
  try {
    const result = fn();
    if (result && typeof result.then === 'function') throw new Error('transaction() needs a synchronous function');
    db.exec(level === 0 ? 'COMMIT' : `RELEASE ${name}`);
    return result;
  } catch (err) {
    db.exec(level === 0 ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`);
    throw err;
  } finally {
    depth.set(db, level);
  }
}
