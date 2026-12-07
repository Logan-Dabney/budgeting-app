// Recurring bills and paychecks (domains/planning/recurring.ts): the transactions they're
// spotted in. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import type { CategoryKind } from '../../../../../shared/types/categories.ts';
import { rows } from '../../rows.ts';

export interface RecurringCandidate {
  transaction_id: string;
  account_id: string;
  date: string;
  name: string;
  merchant_name: string | null;
  amount: number;
  pending: number;
  category: string | null;
  category_kind: CategoryKind | null;
}

export interface RecurringReads {
  /** Whole transactions from that day on, with their category. */
  transactionsSince(date: string): RecurringCandidate[];
}

export function recurringReads(db: DatabaseSync) {
  const transactionsSince = db.prepare(
    `
    SELECT t.transaction_id, t.account_id, t.date, t.name, t.merchant_name, t.amount, t.pending,
      c.name AS category, c.kind AS category_kind
    FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
    WHERE t.date >= ?`,
  );

  return {
    transactionsSince: (date) => rows<RecurringCandidate>(transactionsSince.all(date)),
  } satisfies RecurringReads;
}
