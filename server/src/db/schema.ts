// The transaction_lines view. The tables and indexes come from the SQL files in
// migrations/ (see migrate.ts).
import type { DatabaseSync } from 'node:sqlite';
import { COUNTED_PART, COUNTED_WHOLE, IS_PAYBACK } from './owed-sql.ts';

// Spending as it should be counted by category: one row per transaction, or
// one row per split for a split transaction (amount and category from the
// split, fund_id too). Budgets, trends, reports and the tax helper read this instead of
// transactions. Hidden transactions (hidden = 1) are left out, so nothing that counts
// money sees them. A part someone owes you is left out while you expect it back, and so is
// money that pays one back (owed-sql.ts). Rebuilt on every start so it picks up schema changes.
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

export function createViews(db: DatabaseSync) {
  const cols = LINE_COLUMNS.map((c) => `t.${c}`).join(', ');
  db.exec(`DROP VIEW IF EXISTS transaction_lines;
    CREATE VIEW transaction_lines AS
      SELECT ${cols}, ${COUNTED_WHOLE} AS amount, t.category_id, t.category_source, t.fund_id,
        NULL AS split_id, NULL AS split_note, NULL AS split_tax_tag, t.amount AS total_amount
      FROM transactions t
      WHERE t.hidden = 0 AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id)
        AND (NOT ${IS_PAYBACK} OR ${COUNTED_WHOLE} < 0)
      UNION ALL
      SELECT ${cols}, ${COUNTED_PART}, s.category_id, 'split', s.fund_id,
        s.id, s.note, s.tax_tag, t.amount
      FROM transactions t JOIN transaction_splits s ON s.transaction_id = t.transaction_id
      WHERE t.hidden = 0 AND (s.owed_by IS NULL OR ${COUNTED_PART} > 0);`);
}
