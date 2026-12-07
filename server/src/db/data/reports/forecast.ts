// The cash forecast (domains/planning/forecast.ts): recent spending. Read-only.
// The cash accounts it follows come from the account store.
import type { DatabaseSync } from 'node:sqlite';
import { rows } from '../../rows.ts';

export interface ForecastReads {
  /** Spending lines after one day, up to and including another. */
  expenseLinesAfter(after: string, to: string): { transaction_id: string; amount: number }[];
}

export function forecastReads(db: DatabaseSync) {
  const expenseLinesAfter = db.prepare(
    `
    SELECT t.transaction_id, t.amount FROM transaction_lines t JOIN categories c ON c.id = t.category_id
    WHERE c.kind = 'expense' AND t.date > ? AND t.date <= ?`,
  );

  return {
    expenseLinesAfter: (after, to) =>
      rows<{ transaction_id: string; amount: number }>(expenseLinesAfter.all(after, to)),
  } satisfies ForecastReads;
}
