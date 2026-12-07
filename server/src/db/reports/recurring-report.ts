// The recurring report. Read-only: whole transactions with their category.
import type { DatabaseSync } from 'node:sqlite';
import type { IReadonlyRecurringReport } from '../interfaces/recurring-report.ts';
import type { RecurringCandidate } from '../types/recurring-report.ts';
import { Statement } from '../statement.ts';

export class RecurringReport implements IReadonlyRecurringReport {
  #since: Statement<[date: string], RecurringCandidate>;

  constructor(db: DatabaseSync) {
    this.#since = new Statement(
      db,
      `
      SELECT t.transaction_id, t.account_id, t.date, t.name, t.merchant_name, t.amount, t.pending,
        c.name AS category, c.kind AS category_kind
      FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.date >= ?`,
    );
  }

  getTransactionsSince(date: string): RecurringCandidate[] {
    return this.#since.all(date);
  }
}
