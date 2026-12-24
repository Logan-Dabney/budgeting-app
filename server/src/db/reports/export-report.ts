// The export report. Read-only: your transactions as CSV lines, and every table you would take
// with you, for the full export (domains/export/export-service.ts).
//
// Tables are listed one by one, so a new table is left out until someone adds it here (the export
// test fails until it is listed here or in its list of tables never exported). Most are copied
// whole; the two with something secret name their columns. The test also lists every exported
// column, so a new column waits for someone to decide it may go out.
import { SETTING_DEFAULTS, SETTING_KEYS, TAX_SETTING_KEY } from '../../config/constants.ts';
import type { IReadonlyExportReport } from '../interfaces/export-report.ts';
import type { ExportRow, ExportTransactionLine } from '../types/export-report.ts';
import type { SettingRow } from '../types/setting.ts';
import { COUNTED_PART, COUNTED_WHOLE } from '../owed-sql.ts';
import { BaseReport } from './base-report.ts';

const EXPORTED_TABLES: Record<string, string> = {
  // Never access_token_enc (the bank's key to your account) or the sync cursor.
  items: `SELECT item_id, institution_id, institution_name, kind, provider, last_synced_at, last_error, created_at,
      linked_by
    FROM items ORDER BY created_at, item_id`,
  accounts: 'SELECT * FROM accounts ORDER BY item_id, account_id',
  transactions: 'SELECT * FROM transactions ORDER BY date, transaction_id',
  transaction_splits: 'SELECT * FROM transaction_splits ORDER BY transaction_id, sort_order, id',
  paybacks: 'SELECT * FROM paybacks ORDER BY id',
  shared_costs: 'SELECT * FROM shared_costs ORDER BY id',
  settle_ups: 'SELECT * FROM settle_ups ORDER BY id',
  usual_splits: 'SELECT * FROM usual_splits ORDER BY first_id, second_id',
  transaction_notes: 'SELECT * FROM transaction_notes ORDER BY transaction_id',
  tax_tags: 'SELECT * FROM tax_tags ORDER BY transaction_id',
  // That a receipt is there, never the photo itself.
  receipts: 'SELECT id, transaction_id, mime, bytes, created_at FROM receipts WHERE deleted_at IS NULL ORDER BY id',
  categories: 'SELECT * FROM categories ORDER BY sort_order, id',
  rules: 'SELECT * FROM rules ORDER BY id',
  month_budgets: 'SELECT * FROM month_budgets ORDER BY month, category_id',
  allocations: 'SELECT * FROM allocations ORDER BY month, id',
  goals: 'SELECT * FROM goals ORDER BY id',
  funds: 'SELECT * FROM funds ORDER BY id',
  fund_contributions: 'SELECT * FROM fund_contributions ORDER BY date, id',
  net_worth_snapshots: 'SELECT * FROM net_worth_snapshots ORDER BY date',
  holdings: 'SELECT * FROM holdings ORDER BY account_id, security_id',
  investment_transactions: 'SELECT * FROM investment_transactions ORDER BY date, investment_transaction_id',
  mortgage_details: 'SELECT * FROM mortgage_details ORDER BY account_id',
  mortgage_plans: 'SELECT * FROM mortgage_plans ORDER BY account_id',
  home_values: 'SELECT * FROM home_values ORDER BY account_id',
};

// Settings you chose. Never the push keys or anything else kept in the settings table.
const EXPORTED_SETTING_KEYS: readonly string[] = [...Object.keys(SETTING_DEFAULTS), SETTING_KEYS.retirementPlan];
const isExportedSetting = (key: string): boolean => EXPORTED_SETTING_KEYS.includes(key) || TAX_SETTING_KEY.test(key);

export class ExportReport extends BaseReport implements IReadonlyExportReport {
  // A split transaction's line takes the part's amount, category, fund and tax tag (the
  // transaction's tag when the part has none), like the transaction_lines view, but hidden
  // transactions are kept: this is everything you have. So are parts someone owes you and the money
  // that paid them back, with the amount that counts (0 for one still owed).
  #lines = this.db.prepare<{ from: string | null; to: string | null }, ExportTransactionLine>(`
      SELECT t.transaction_id, t.date, a.name AS account_name, t.name, n.display_name, t.merchant_name,
        CASE WHEN s.id IS NULL THEN ${COUNTED_WHOLE} ELSE ${COUNTED_PART} END AS amount, t.amount AS total_amount,
        s.owed_by,
        c.name AS category_name, f.name AS fund_name,
        CASE WHEN s.id IS NULL THEN NULL
          ELSE ROW_NUMBER() OVER (PARTITION BY t.transaction_id ORDER BY s.sort_order, s.id) END AS split_part,
        CASE WHEN s.id IS NULL THEN NULL ELSE COUNT(s.id) OVER (PARTITION BY t.transaction_id) END AS split_parts,
        s.note AS split_note, COALESCE(s.tax_tag, x.tag) AS tax_tag, t.pending, t.hidden, n.note
      FROM transactions t
      JOIN accounts a USING (account_id)
      LEFT JOIN transaction_splits s ON s.transaction_id = t.transaction_id
      LEFT JOIN categories c ON c.id = CASE WHEN s.id IS NULL THEN t.category_id ELSE s.category_id END
      LEFT JOIN funds f ON f.id = CASE WHEN s.id IS NULL THEN t.fund_id ELSE s.fund_id END
      LEFT JOIN transaction_notes n ON n.transaction_id = t.transaction_id
      LEFT JOIN tax_tags x ON x.transaction_id = t.transaction_id
      WHERE (:from IS NULL OR t.date >= :from) AND (:to IS NULL OR t.date <= :to)
      ORDER BY t.date, t.transaction_id, split_part`);
  #tables = Object.entries(EXPORTED_TABLES).map(([name, sql]) => ({ name, rows: this.db.prepare<[], ExportRow>(sql) }));
  // Only candidate keys are read (the push keys never leave the database), then checked exactly.
  #settings = this.db.prepare<{ keys: string }, SettingRow>(`
      SELECT key, value FROM settings
      WHERE key IN (SELECT value FROM json_each(:keys)) OR key GLOB 'tax_*' ORDER BY key`);

  getTransactionLinesOldestFirst(from: string | null, to: string | null): ExportTransactionLine[] {
    return this.#lines.all({ from, to });
  }

  getExportedTables(): Record<string, ExportRow[]> {
    return Object.fromEntries(this.#tables.map(({ name, rows }) => [name, rows.all()]));
  }

  getExportedSettings(): SettingRow[] {
    return this.#settings
      .all({ keys: JSON.stringify(EXPORTED_SETTING_KEYS) })
      .filter((row) => isExportedSetting(row.key));
  }
}
