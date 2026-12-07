// The alerts report. Read-only: transaction lines and charges with their categories.
import type { DatabaseSync } from 'node:sqlite';
import type { IReadonlyAlertReport } from '../interfaces/alert-report.ts';
import type { LineCategory, ChargeWithCategory } from '../types/alert-report.ts';
import { Statement } from '../statement.ts';

export class AlertReport implements IReadonlyAlertReport {
  #lineCategories: Statement<{ from: string; to: string }, LineCategory>;
  #largeCharges: Statement<{ minAmount: number; since: string }, ChargeWithCategory>;

  constructor(db: DatabaseSync) {
    this.#lineCategories = new Statement(
      db,
      'SELECT transaction_id, category_id FROM transaction_lines WHERE date BETWEEN :from AND :to',
    );
    this.#largeCharges = new Statement(
      db,
      `
      SELECT t.*, c.name AS category FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.amount >= :minAmount AND t.date >= :since AND COALESCE(c.kind, 'expense') != 'transfer'`,
    );
  }

  getLineCategoriesBetween(from: string, to: string): LineCategory[] {
    return this.#lineCategories.all({ from, to });
  }

  getLargeChargesSince(minAmount: number, since: string): ChargeWithCategory[] {
    return this.#largeCharges.all({ minAmount, since });
  }
}
