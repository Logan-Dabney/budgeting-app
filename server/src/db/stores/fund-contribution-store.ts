// The fund_contributions table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { IFundContributionStore } from '../interfaces/fund-contribution-store.ts';
import type {
  FundContributionRow,
  NewFundContribution,
  FundContributionSummary,
  FundContributionTotal,
} from '../types/fund-contribution.ts';
import { Statement } from '../statement.ts';

export class FundContributionStore implements IFundContributionStore {
  #byId: Statement<[id: number], FundContributionRow>;
  #totals: Statement<[monthStart: string], FundContributionTotal>;
  #newestFirst: Statement<{ fundIds: string; limit: number }, FundContributionSummary>;
  #insert: Statement<NewFundContribution>;
  #delete: Statement<[id: number]>;
  #deleteMonthEnd: Statement<[month: string]>;

  constructor(db: DatabaseSync) {
    this.#byId = new Statement(db, 'SELECT * FROM fund_contributions WHERE id = ?');
    this.#totals = new Statement(
      db,
      `SELECT fund_id, SUM(amount) AS total,
        SUM(CASE WHEN date >= ? THEN amount ELSE 0 END) AS this_month
      FROM fund_contributions GROUP BY fund_id`,
    );
    // The fund ids arrive as one JSON list.
    this.#newestFirst = new Statement(
      db,
      `SELECT id, fund_id, date, amount, note, allocation_id FROM fund_contributions
      WHERE fund_id IN (SELECT value FROM json_each(:fundIds)) ORDER BY date DESC, id DESC LIMIT :limit`,
    );
    this.#insert = new Statement(
      db,
      `INSERT INTO fund_contributions (fund_id, date, amount, note, allocation_id)
        VALUES (:fund_id, :date, :amount, :note, :allocation_id)`,
    );
    this.#delete = new Statement(db, 'DELETE FROM fund_contributions WHERE id = ?');
    // Writes this table, so it lives here although it reads allocations.
    this.#deleteMonthEnd = new Statement(
      db,
      'DELETE FROM fund_contributions WHERE allocation_id IN (SELECT id FROM allocations WHERE month = ?)',
    );
  }

  getFundContributionById(id: number): FundContributionRow | undefined {
    return this.#byId.get(id);
  }

  getFundContributionTotals(monthStart: string): FundContributionTotal[] {
    return this.#totals.all(monthStart);
  }

  getFundContributionsNewestFirst(fundIds: number[], limit: number): FundContributionSummary[] {
    return this.#newestFirst.all({ fundIds: JSON.stringify(fundIds), limit });
  }

  insertFundContribution(contribution: NewFundContribution): number {
    const result = this.#insert.run({
      fund_id: contribution.fund_id,
      date: contribution.date,
      amount: contribution.amount,
      note: contribution.note,
      allocation_id: contribution.allocation_id,
    });
    return Number(result.lastInsertRowid);
  }

  deleteFundContribution(id: number): void {
    this.#delete.run(id);
  }

  deleteMonthEndFundContributions(month: string): void {
    this.#deleteMonthEnd.run(month);
  }
}
