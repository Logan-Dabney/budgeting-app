// The alerts report. Read-only: transaction lines and charges with their categories.
import type { IReadonlyAlertReport } from '../interfaces/alert-report.ts';
import type { LineCategory, ChargeWithCategory } from '../types/alert-report.ts';
import type { Database } from '../database.ts';
import type { Statement } from '../statement.ts';

export class AlertReport implements IReadonlyAlertReport {
  #lineCategories: Statement<{ from: string; to: string }, LineCategory>;
  #largeCharges: Statement<{ minAmount: number; since: string }, ChargeWithCategory>;

  constructor(db: Database) {
    this.#lineCategories = db.prepare(
      'SELECT transaction_id, category_id FROM transaction_lines WHERE date BETWEEN :from AND :to',
    );
    this.#largeCharges = db.prepare(`
      SELECT t.*, c.name AS category FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.amount >= :minAmount AND t.date >= :since AND COALESCE(c.kind, 'expense') != 'transfer'`);
  }

  getLineCategoriesBetween(from: string, to: string): LineCategory[] {
    return this.#lineCategories.all({ from, to });
  }

  getLargeChargesSince(minAmount: number, since: string): ChargeWithCategory[] {
    return this.#largeCharges.all({ minAmount, since });
  }
}
