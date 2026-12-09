// The alerts report. Read-only: transaction lines and charges with their categories,
// hidden transactions left out.
import type { IReadonlyAlertReport } from '../interfaces/alert-report.ts';
import type { LineCategory, ChargeWithCategory } from '../types/alert-report.ts';
import { BaseReport } from './base-report.ts';

export class AlertReport extends BaseReport implements IReadonlyAlertReport {
  #lineCategories = this.db.prepare<{ from: string; to: string }, LineCategory>(
    'SELECT transaction_id, category_id FROM transaction_lines WHERE date BETWEEN :from AND :to',
  );
  #largeCharges = this.db.prepare<{ minAmount: number; since: string }, ChargeWithCategory>(`
      SELECT t.*, c.name AS category FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.hidden = 0 AND t.amount >= :minAmount AND t.date >= :since AND COALESCE(c.kind, 'expense') != 'transfer'`);

  getLineCategoriesBetween(from: string, to: string): LineCategory[] {
    return this.#lineCategories.all({ from, to });
  }

  getLargeChargesSince(minAmount: number, since: string): ChargeWithCategory[] {
    return this.#largeCharges.all({ minAmount, since });
  }
}
