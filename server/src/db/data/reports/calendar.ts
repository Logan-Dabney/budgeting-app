// The bill calendar (domains/planning/calendar.ts): what was actually paid or received on
// each day. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import { rows } from '../../rows.ts';

export interface CalendarReads {
  /** Whole transactions between two days (inclusive). */
  transactionsBetween(
    from: string,
    to: string,
  ): { transaction_id: string; date: string; amount: number; pending: number }[];
}

export function calendarReads(db: DatabaseSync) {
  const transactionsBetween = db.prepare(
    'SELECT transaction_id, date, amount, pending FROM transactions WHERE date BETWEEN ? AND ?',
  );

  return {
    transactionsBetween: (from, to) =>
      rows<{ transaction_id: string; date: string; amount: number; pending: number }>(
        transactionsBetween.all(from, to),
      ),
  } satisfies CalendarReads;
}
