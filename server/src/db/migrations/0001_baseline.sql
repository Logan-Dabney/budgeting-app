-- 0001: the whole schema as of the switch to SQL migration files (December 2026).
--
-- Never edit this file: the server refuses to start when an applied file has
-- changed. A change to the schema is a new file at the end (see CONTRIBUTING.md,
-- "Changing the database").
--
-- Each CREATE TABLE is copied exactly from a new database made by the code
-- before this file existed, so new databases and old upgraded ones are the
-- same, down to the text SQLite stores. That is why some tables have their
-- later columns on the last line (", lasting ...": added by ALTER TABLE ADD
-- COLUMN) and some have their name in quotes ("rules": rebuilt to add the
-- fund_id foreign key). Databases made before this file get the same schema
-- from the frozen upgrade in db/legacy.ts, and then this file is recorded as
-- applied without running.

-- kind: 'expense' counts toward spending, 'income' toward income,
-- 'transfer' is ignored (moving money between your own accounts).
CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense', 'income', 'transfer')),
  monthly_budget REAL NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- "If the merchant or description contains <pattern>, use <category>".
CREATE TABLE "rules" (
  id INTEGER PRIMARY KEY,
  pattern TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
, starts_on TEXT, min_amount REAL, max_amount REAL, fund_id INTEGER REFERENCES funds(id) ON DELETE SET NULL);

-- A budget for one category in one month, overriding monthly_budget.
CREATE TABLE month_budgets (
  month TEXT NOT NULL,            -- 'YYYY-MM'
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  amount REAL NOT NULL,
  PRIMARY KEY (month, category_id)
);

CREATE TABLE goals (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  target_amount REAL,             -- NULL for the emergency fund = work it out from spending
  saved_amount REAL NOT NULL DEFAULT 0,
  target_date TEXT,               -- 'YYYY-MM-DD', optional
  is_emergency_fund INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- What you decided to do with a month's leftover money.
CREATE TABLE allocations (
  id INTEGER PRIMARY KEY,
  month TEXT NOT NULL,
  type TEXT NOT NULL,             -- 'goal' | 'raise_budget' | 'debt' | 'invest' | 'savings'
  target_id INTEGER,              -- goal id, category id, or account id for debt
  label TEXT NOT NULL,
  amount REAL NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- One row per day: what you own minus what you owe.
CREATE TABLE net_worth_snapshots (
  date TEXT PRIMARY KEY,          -- 'YYYY-MM-DD'
  cash REAL NOT NULL,
  investments REAL NOT NULL,
  other_assets REAL NOT NULL,
  liabilities REAL NOT NULL,
  net_worth REAL NOT NULL
);

-- Alerts shown in the app (and pushed to the phone). key stops duplicates.
CREATE TABLE alerts (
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

CREATE TABLE push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  subscription TEXT NOT NULL,     -- JSON from PushManager.subscribe()
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Face ID / Touch ID keys (WebAuthn passkeys) that can unlock the app.
CREATE TABLE passkeys (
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
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  passkey_id TEXT REFERENCES passkeys(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL
, lasting INTEGER NOT NULL DEFAULT 0, passcode_mark TEXT);

CREATE TABLE items (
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

CREATE TABLE accounts (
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
, interest_rate REAL, min_payment REAL, note TEXT, next_payment_due TEXT, terms_source TEXT);

-- amount follows Plaid's convention: positive = money leaving the account.
CREATE TABLE "transactions" (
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
, fund_id INTEGER REFERENCES funds(id) ON DELETE SET NULL, fund_source TEXT);
CREATE INDEX idx_transactions_date ON transactions(date);
CREATE INDEX idx_transactions_account ON transactions(account_id);

CREATE TABLE holdings (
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
CREATE TABLE investment_transactions (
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
CREATE INDEX idx_inv_txn_date ON investment_transactions(date);

-- Extra mortgage facts. source 'plaid' = from the lender through Plaid
-- Liabilities; 'manual' = a mortgage you added, kept current from payments.
CREATE TABLE mortgage_details (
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
CREATE TABLE home_values (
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
, bedrooms REAL, bathrooms REAL, square_footage REAL, rentcast_facts TEXT, comparables INTEGER);

-- Your own tax tags for transactions (see taxes.js). 'none' = not tax-related,
-- even if the app guessed it was. No row = the app's guess.
CREATE TABLE tax_tags (
  transaction_id TEXT PRIMARY KEY REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Receipt photos for a transaction (see receipts.js). Stored in the database
-- so they sit in the data volume and are included in backups.
CREATE TABLE receipts (
  id INTEGER PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_receipts_txn ON receipts(transaction_id);

-- One transaction split across several categories (a Target run that's part
-- groceries, part household). The amounts add up to the transaction's amount
-- and follow its sign. A transaction with splits counts toward each split's
-- category instead of its own; see the transaction_lines view.
CREATE TABLE "transaction_splits" (
  id INTEGER PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  amount REAL NOT NULL,
  note TEXT,
  tax_tag TEXT,                 -- like tax_tags.tag, for this part only; NULL = the transaction's tag
  sort_order INTEGER NOT NULL DEFAULT 0
, fund_id INTEGER REFERENCES funds(id) ON DELETE SET NULL);
CREATE INDEX idx_splits_txn ON transaction_splits(transaction_id);

-- Your mortgage payoff plan: extra payments on top of the regular one.
CREATE TABLE mortgage_plans (
  account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
  extra_monthly REAL NOT NULL DEFAULT 0,
  extra_annual REAL NOT NULL DEFAULT 0,
  annual_month INTEGER NOT NULL DEFAULT 12,  -- 1-12, when the yearly extra goes in
  one_time TEXT NOT NULL DEFAULT '[]',       -- JSON: [{ month: 'YYYY-MM', amount }]
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Sinking funds (see funds.js): money set aside each month for a known cost.
-- parent_id makes a fund a group inside another fund (one level deep).
CREATE TABLE funds (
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
CREATE TABLE fund_contributions (
  id INTEGER PRIMARY KEY,
  fund_id INTEGER NOT NULL REFERENCES funds(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  amount REAL NOT NULL,
  note TEXT,
  allocation_id INTEGER REFERENCES allocations(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_fund_contrib_fund ON fund_contributions(fund_id);

-- RentCast requests made each month ('YYYY-MM'), for the hard monthly cap.
CREATE TABLE rentcast_usage (
  month TEXT PRIMARY KEY,
  requests INTEGER NOT NULL DEFAULT 0
);

-- The old code counted its migrations in PRAGMA user_version and had run 1.
-- Set it the same here so an older release opening this database runs nothing.
-- Later files leave user_version alone: schema_migrations is the record now.
PRAGMA user_version = 1;
