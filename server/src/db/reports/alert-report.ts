// The alerts report. Read-only: transaction lines and charges with their categories,
// hidden transactions left out.
import type { IReadonlyAlertReport } from '../interfaces/alert-report.ts';
import type { LineCategory, ChargeWithCategory } from '../types/alert-report.ts';
import { IS_PAYBACK } from '../owed-sql.ts';
import { BaseReport } from './base-report.ts';

export class AlertReport extends BaseReport implements IReadonlyAlertReport {
  #lineCategories = this.db.prepare<{ from: string; to: string }, LineCategory>(
    'SELECT transaction_id, category_id FROM transaction_lines WHERE date BETWEEN :from AND :to',
  );
  #largeCharges = this.db.prepare<{ minAmount: number; since: string }, ChargeWithCategory>(`
      SELECT t.*, c.name AS category FROM shared_transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.hidden = 0 AND t.amount >= :minAmount AND t.date >= :since AND COALESCE(c.kind, 'expense') != 'transfer'`);

  // Money back on a spending category: not a paycheck, not a transfer. Pending ones are left
  // out, because a refund matters once it posts and the posted one gets a new id. A deposit to a bank
  // account that nobody could name is left out too: it is as likely a paycheck as money back.
  // Money linked to what someone owes you is theirs, not a refund.
  #refunds = this.db.prepare<{ minAmount: number; since: string }, ChargeWithCategory>(`
      SELECT t.*, c.name AS category FROM shared_transactions t JOIN categories c ON c.id = t.category_id
        JOIN account_labels a ON a.account_id = t.account_id
      WHERE t.hidden = 0 AND t.pending = 0 AND t.amount <= -:minAmount AND t.date >= :since AND c.kind = 'expense'
        AND NOT ${IS_PAYBACK}
        AND NOT (t.category_source IS 'plaid' AND t.plaid_category_primary IS NULL AND COALESCE(a.type, '') = 'depository')`);

  getLineCategoriesBetween(from: string, to: string): LineCategory[] {
    return this.#lineCategories.all({ from, to });
  }

  getLargeChargesSince(minAmount: number, since: string): ChargeWithCategory[] {
    return this.#largeCharges.all({ minAmount, since });
  }

  getRefundsSince(minAmount: number, since: string): ChargeWithCategory[] {
    return this.#refunds.all({ minAmount, since });
  }
}
