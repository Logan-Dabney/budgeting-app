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
import {
  ACCOUNT_NAME,
  SEEN_ACCOUNT_ID,
  SEES_ACCOUNT,
  SEES_ACTIVITY,
  SEES_LINK,
  SEES_TRANSACTION,
} from '../privacy-sql.ts';
import { BaseReport } from './base-report.ts';

// What hangs on an account or a transaction goes out only to someone who sees that account or transaction.
const OF_SEEN_ACCOUNT = `account_id IN (SELECT a.account_id FROM accounts a WHERE ${SEES_ACCOUNT})`;
const SEEN_TRANSACTION_IDS = `(SELECT t.transaction_id FROM transactions t JOIN accounts a USING (account_id) WHERE ${SEES_TRANSACTION})`;
const OF_SEEN_TRANSACTION = `transaction_id IN ${SEEN_TRANSACTION_IDS}`;

const EXPORTED_TABLES: Record<string, string> = {
  // Never access_token_enc (the bank's key to your account) or the sync cursor.
  // SimpleFIN's problems name accounts, so only who linked it gets them.
  items: `SELECT i.item_id, i.institution_id, i.institution_name, i.kind, i.provider, i.last_synced_at,
      CASE WHEN i.provider = 'simplefin' AND i.linked_by IS NOT :viewerId THEN NULL ELSE i.last_error END AS last_error,
      i.created_at, i.linked_by,
      CASE WHEN i.linked_by = :viewerId THEN i.new_accounts_private ELSE 0 END AS new_accounts_private
    FROM items i WHERE ${SEES_LINK} ORDER BY i.created_at, i.item_id`,
  accounts: `SELECT a.* FROM accounts a WHERE ${SEES_ACCOUNT} ORDER BY a.item_id, a.account_id`,
  transactions: `SELECT t.*, ${SEEN_ACCOUNT_ID} AS account_id FROM transactions t JOIN accounts a USING (account_id)
    WHERE ${SEES_TRANSACTION} ORDER BY t.date, t.transaction_id`,
  transaction_splits: `SELECT * FROM transaction_splits WHERE ${OF_SEEN_TRANSACTION} ORDER BY transaction_id, sort_order, id`,
  paybacks: `SELECT * FROM paybacks
    WHERE split_id IN (SELECT id FROM transaction_splits WHERE ${OF_SEEN_TRANSACTION})
      AND (transaction_id IS NULL OR ${OF_SEEN_TRANSACTION})
    ORDER BY id`,
  shared_costs: 'SELECT * FROM shared_costs ORDER BY id',
  settle_ups: 'SELECT * FROM settle_ups ORDER BY id',
  usual_splits: 'SELECT * FROM usual_splits ORDER BY first_id, second_id',
  transaction_notes: `SELECT * FROM transaction_notes WHERE ${OF_SEEN_TRANSACTION} ORDER BY transaction_id`,
  tax_tags: `SELECT * FROM tax_tags WHERE ${OF_SEEN_TRANSACTION} ORDER BY transaction_id`,
  // That a receipt is there, never the photo itself.
  receipts: `SELECT id, transaction_id, mime, bytes, created_at FROM receipts
    WHERE deleted_at IS NULL AND ${OF_SEEN_TRANSACTION} ORDER BY id`,
  categories: 'SELECT * FROM categories ORDER BY sort_order, id',
  rules: 'SELECT * FROM rules ORDER BY id',
  month_budgets: 'SELECT * FROM month_budgets ORDER BY month, category_id',
  allocations: 'SELECT * FROM allocations ORDER BY month, id',
  goals: 'SELECT * FROM goals ORDER BY id',
  funds: 'SELECT * FROM funds ORDER BY id',
  fund_contributions: 'SELECT * FROM fund_contributions ORDER BY date, id',
  net_worth_snapshots: 'SELECT * FROM net_worth_snapshots ORDER BY date',
  holdings: `SELECT * FROM holdings WHERE ${OF_SEEN_ACCOUNT} ORDER BY account_id, security_id`,
  investment_transactions: `SELECT t.*, ${SEEN_ACCOUNT_ID} AS account_id
    FROM investment_transactions t JOIN accounts a USING (account_id)
    WHERE ${SEES_ACTIVITY} ORDER BY t.date, t.investment_transaction_id`,
  mortgage_details: `SELECT * FROM mortgage_details WHERE ${OF_SEEN_ACCOUNT} ORDER BY account_id`,
  mortgage_plans: `SELECT * FROM mortgage_plans WHERE ${OF_SEEN_ACCOUNT} ORDER BY account_id`,
  home_values: `SELECT * FROM home_values WHERE ${OF_SEEN_ACCOUNT} ORDER BY account_id`,
};

// Settings you chose. Never the push keys or anything else kept in the settings table.
const EXPORTED_SETTING_KEYS: readonly string[] = [...Object.keys(SETTING_DEFAULTS), SETTING_KEYS.retirementPlan];
const isExportedSetting = (key: string): boolean => EXPORTED_SETTING_KEYS.includes(key) || TAX_SETTING_KEY.test(key);

export class ExportReport extends BaseReport implements IReadonlyExportReport {
  // A split transaction's line takes the part's amount, category, fund and tax tag (the
  // transaction's tag when the part has none), like the transaction_lines view, but hidden
  // transactions are kept: this is everything you have. So are parts someone owes you and the money
  // that paid them back, with the amount that counts (0 for one still owed).
  #lines = this.db.prepare<{ from: string | null; to: string | null; viewerId: number }, ExportTransactionLine>(`
      SELECT t.transaction_id, t.date, ${ACCOUNT_NAME} AS account_name, t.name, n.display_name, t.merchant_name,
        CASE WHEN s.id IS NULL THEN ${COUNTED_WHOLE} ELSE ${COUNTED_PART} END AS amount, t.amount AS total_amount,
        s.owed_by,
        c.name AS category_name, f.name AS fund_name,
        CASE WHEN s.id IS NULL THEN NULL
          ELSE ROW_NUMBER() OVER (PARTITION BY t.transaction_id ORDER BY s.sort_order, s.id) END AS split_part,
        CASE WHEN s.id IS NULL THEN NULL ELSE COUNT(s.id) OVER (PARTITION BY t.transaction_id) END AS split_parts,
        s.note AS split_note, COALESCE(s.tax_tag, x.tag) AS tax_tag, t.pending, t.hidden, n.note
      FROM transactions t
      JOIN accounts a USING (account_id)
      JOIN account_labels l USING (account_id)
      LEFT JOIN transaction_splits s ON s.transaction_id = t.transaction_id
      LEFT JOIN categories c ON c.id = CASE WHEN s.id IS NULL THEN t.category_id ELSE s.category_id END
      LEFT JOIN funds f ON f.id = CASE WHEN s.id IS NULL THEN t.fund_id ELSE s.fund_id END
      LEFT JOIN transaction_notes n ON n.transaction_id = t.transaction_id
      LEFT JOIN tax_tags x ON x.transaction_id = t.transaction_id
      WHERE (:from IS NULL OR t.date >= :from) AND (:to IS NULL OR t.date <= :to) AND ${SEES_TRANSACTION}
      ORDER BY t.date, t.transaction_id, split_part`);
  #tables = Object.entries(EXPORTED_TABLES).map(([name, sql]) => {
    // SQLite refuses a value the query has no use for.
    if (!sql.includes(':viewerId')) {
      const rows = this.db.prepare<[], ExportRow>(sql);
      return { name, getRows: () => rows.all() };
    }
    const rows = this.db.prepare<{ viewerId: number }, ExportRow>(sql);
    return { name, getRows: (viewerId: number) => rows.all({ viewerId }) };
  });
  // Only candidate keys are read (the push keys never leave the database), then checked exactly.
  #settings = this.db.prepare<{ keys: string }, SettingRow>(`
      SELECT key, value FROM settings
      WHERE key IN (SELECT value FROM json_each(:keys)) OR key GLOB 'tax_*' ORDER BY key`);

  getTransactionLinesOldestFirst(from: string | null, to: string | null, viewerId: number): ExportTransactionLine[] {
    return this.#lines.all({ from, to, viewerId });
  }

  getExportedTables(viewerId: number): Record<string, ExportRow[]> {
    return Object.fromEntries(this.#tables.map(({ name, getRows }) => [name, getRows(viewerId)]));
  }

  getExportedSettings(): SettingRow[] {
    return this.#settings
      .all({ keys: JSON.stringify(EXPORTED_SETTING_KEYS) })
      .filter((row) => isExportedSetting(row.key));
  }
}
