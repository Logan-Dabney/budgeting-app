// The views: what everyone who uses the app sees, and transaction_lines over that. The tables and indexes come from the SQL files in
// migrations/ (see migrate.ts).
import type { DatabaseSync } from 'node:sqlite';
import { COUNTED_PART, COUNTED_WHOLE, IS_PAYBACK } from './owed-sql.ts';

// Spending as it should be counted by category: one row per transaction, or
// one row per split for a split transaction (amount and category from the
// split, fund_id too). Budgets, trends, reports and the tax helper read this instead of
// transactions. Hidden transactions (hidden = 1) are left out, so nothing that counts
// money sees them. A part someone owes you is left out while you expect it back, and so is
// money that pays one back (owed-sql.ts).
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

// Private accounts (0017_add_private_accounts.sql) are in none of the shared_ views, but for two things in
// shared_transactions: what everyone saw before an account was private, so past months stay as they were, and each
// charge its owner shares. The list of private accounts is looked up once per query, not once per row.
const PRIVATE_ACCOUNTS = '(SELECT account_id FROM accounts WHERE private_from IS NOT NULL)';
const SHARED_VIEWS: Record<string, string> = {
  shared_accounts: 'SELECT * FROM accounts WHERE private_from IS NULL',
  // Every account, for the name beside a transaction: a private one is only "Sam’s private account", and what is
  // left of a deleted one, which nobody added, has a name for everyone.
  account_labels: `SELECT a.account_id, a.type, a.subtype, a.person_id,
      CASE WHEN a.private_from IS NULL OR a.added_by IS NULL THEN a.name ELSE COALESCE(p.name, 'Someone') || '’s private account' END AS name
    FROM accounts a LEFT JOIN people p ON p.id = a.added_by`,
  shared_transactions: `SELECT t.* FROM transactions t
    WHERE t.account_id NOT IN ${PRIVATE_ACCOUNTS} OR t.stays_shared = 1
      OR EXISTS (SELECT 1 FROM shared_costs x WHERE x.transaction_id = t.transaction_id)`,
  shared_investment_transactions: `SELECT t.* FROM investment_transactions t
    WHERE t.account_id NOT IN ${PRIVATE_ACCOUNTS} OR t.stays_shared = 1`,
};

/** Before a schema change: a table a view reads can't be rebuilt. createViews makes them again after. */
export function dropViews(db: DatabaseSync) {
  const views = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'view'").all();
  for (const { name } of views) db.exec(`DROP VIEW "${String(name)}"`);
}

// Made again on every start, so they pick up schema changes.
export function createViews(db: DatabaseSync) {
  dropViews(db);
  for (const [name, sql] of Object.entries(SHARED_VIEWS)) db.exec(`CREATE VIEW ${name} AS ${sql}`);
  const cols = LINE_COLUMNS.map((c) => `t.${c}`).join(', ');
  db.exec(`CREATE VIEW transaction_lines AS
      SELECT ${cols}, ${COUNTED_WHOLE} AS amount, t.category_id, t.category_source, t.fund_id,
        NULL AS split_id, NULL AS split_note, NULL AS split_tax_tag, t.amount AS total_amount
      FROM shared_transactions t
      WHERE t.hidden = 0 AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id)
        AND (NOT ${IS_PAYBACK} OR ${COUNTED_WHOLE} < 0)
      UNION ALL
      SELECT ${cols}, ${COUNTED_PART}, s.category_id, 'split', s.fund_id,
        s.id, s.note, s.tax_tag, t.amount
      FROM shared_transactions t JOIN transaction_splits s ON s.transaction_id = t.transaction_id
      WHERE t.hidden = 0 AND (s.owed_by IS NULL OR ${COUNTED_PART} > 0);`);
}
