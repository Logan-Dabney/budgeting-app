// The cash forecast (domains/planning/forecast.ts): the everyday cash accounts it follows and
// recent spending. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import type { AccountRow } from '../accounts.ts';
import { rows } from '../../rows.ts';

export interface ForecastReads {
  /** Every bank (depository) account. */
  depositoryAccounts(): AccountRow[];
  /** Spending lines after one day, up to and including another. */
  expenseLinesAfter(after: string, to: string): { transaction_id: string; amount: number }[];
}

export function forecastReads(db: DatabaseSync) {
  const depositoryAccounts = db.prepare("SELECT * FROM accounts WHERE type = 'depository'");
  const expenseLinesAfter = db.prepare(
    `
    SELECT t.transaction_id, t.amount FROM transaction_lines t JOIN categories c ON c.id = t.category_id
    WHERE c.kind = 'expense' AND t.date > ? AND t.date <= ?`,
  );

  return {
    depositoryAccounts: () => rows<AccountRow>(depositoryAccounts.all()),
    expenseLinesAfter: (after, to) =>
      rows<{ transaction_id: string; amount: number }>(expenseLinesAfter.all(after, to)),
  } satisfies ForecastReads;
}
