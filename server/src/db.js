import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS items (
  item_id TEXT PRIMARY KEY,
  access_token_enc TEXT NOT NULL,
  institution_id TEXT,
  institution_name TEXT,
  kind TEXT NOT NULL DEFAULT 'bank',          -- 'bank' or 'investments'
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
  category TEXT,                -- our category, filled in by step 2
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
`;

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

export function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
