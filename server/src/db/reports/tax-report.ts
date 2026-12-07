// The tax report. Read-only: investment activity with account names, and
// transaction lines with their account and tax tag.
import type { IReadonlyTaxReport } from '../interfaces/tax-report.ts';
import type { TaxInvestmentActivity, TaxLineRow } from '../types/tax-report.ts';
import { UsesDatabase } from '../database.ts';

export class TaxReport extends UsesDatabase implements IReadonlyTaxReport {
  #investmentActivity = this.db.prepare<[], TaxInvestmentActivity>(`
      SELECT t.*, a.name AS account_name FROM investment_transactions t JOIN accounts a USING (account_id)
      ORDER BY t.date, t.investment_transaction_id`);
  #taggedLines = this.db.prepare<{ from: string; to: string }, TaxLineRow>(`
      SELECT t.transaction_id, t.split_id, t.split_note, t.total_amount, t.date, t.name, t.merchant_name, t.amount, t.pending,
        t.plaid_category_primary, t.plaid_category_detailed, a.name AS account_name, a.type AS account_type,
        a.subtype AS account_subtype, COALESCE(t.split_tax_tag, x.tag) AS tax_tag
      FROM transaction_lines t JOIN accounts a USING (account_id) LEFT JOIN tax_tags x USING (transaction_id)
      WHERE t.date BETWEEN :from AND :to ORDER BY t.date DESC, t.transaction_id, t.split_id`);

  getInvestmentActivityOldestFirst(): TaxInvestmentActivity[] {
    return this.#investmentActivity.all();
  }

  getTaggedLinesNewestFirst(from: string, to: string): TaxLineRow[] {
    return this.#taggedLines.all({ from, to });
  }
}
