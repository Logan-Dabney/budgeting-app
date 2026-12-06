// Spending trends (domains/insights/trends.ts): spending per expense category over a range of
// days. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import { rows } from '../../rows.ts';

export interface TrendsReads {
  /** Spending per expense category between two days (inclusive); categories with none are left out. */
  spendByCategory(from: string, to: string): { id: number; name: string; amount: number }[];
}

export function trendsReads(db: DatabaseSync) {
  const spendByCategory = db.prepare(
    `
    SELECT c.id, c.name, COALESCE(SUM(t.amount), 0) AS amount
    FROM transaction_lines t JOIN categories c ON c.id = t.category_id
    WHERE c.kind = 'expense' AND t.date BETWEEN ? AND ?
    GROUP BY c.id`,
  );

  return {
    spendByCategory: (from, to) => rows<{ id: number; name: string; amount: number }>(spendByCategory.all(from, to)),
  } satisfies TrendsReads;
}
