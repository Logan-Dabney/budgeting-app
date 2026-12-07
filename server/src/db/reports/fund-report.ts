// The funds report. Read-only: transaction lines paid from funds.
import type { DatabaseSync } from 'node:sqlite';
import type { IReadonlyFundReport } from '../interfaces/fund-report.ts';
import type { FundSpentRow, FundSpendingRow, FundCategorySpending } from '../types/fund-report.ts';
import { Statement } from '../statement.ts';

export class FundReport implements IReadonlyFundReport {
  #spent: Statement<[monthStart: string], FundSpentRow>;
  #spending: Statement<{ fundIds: string; limit: number }, FundSpendingRow>;
  #byCategory: Statement<{ from: string; to: string }, FundCategorySpending>;

  constructor(db: DatabaseSync) {
    this.#spent = new Statement(
      db,
      `
      SELECT fund_id, SUM(amount) AS total, COUNT(*) AS n,
        SUM(CASE WHEN date >= ? THEN amount ELSE 0 END) AS this_month
      FROM transaction_lines WHERE fund_id IS NOT NULL GROUP BY fund_id`,
    );
    this.#spending = new Statement(
      db,
      `
      SELECT l.transaction_id, l.split_id, l.fund_id, l.date, l.amount, l.split_note,
        COALESCE(l.merchant_name, l.name) AS name, l.pending, c.name AS category
      FROM transaction_lines l LEFT JOIN categories c ON c.id = l.category_id
      WHERE l.fund_id IN (SELECT value FROM json_each(:fundIds)) ORDER BY l.date DESC LIMIT :limit`,
    );
    this.#byCategory = new Statement(
      db,
      `
      SELECT category_id, SUM(amount) AS amount FROM transaction_lines
      WHERE fund_id IS NOT NULL AND date BETWEEN :from AND :to GROUP BY category_id`,
    );
  }

  getFundSpentTotals(monthStart: string): FundSpentRow[] {
    return this.#spent.all(monthStart);
  }

  getFundSpendingNewestFirst(fundIds: number[], limit: number): FundSpendingRow[] {
    return this.#spending.all({ fundIds: JSON.stringify(fundIds), limit });
  }

  getFundSpendingByCategory(from: string, to: string): FundCategorySpending[] {
    return this.#byCategory.all({ from, to });
  }
}
