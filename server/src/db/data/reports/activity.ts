// The Activity list (domains/transactions/transactions.ts listTransactions): transactions with
// their account, category, tax tag and receipt count, filtered on each call.
// The SQL is built per call from the filters given. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import type { TransactionRow } from '../../types/transaction.ts';
import type { CategoryKind } from '../../../../../shared/types/categories.ts';
import { rows } from '../../rows.ts';

/** Filters; each one left out when empty. */
export interface ActivityFilter {
  from?: string;
  to?: string;
  accountId?: string;
  /** A split transaction counts if one of its parts is in the category. */
  categoryId?: number | null;
  /** Words in the description or merchant. */
  q?: string;
}

export type ActivityRow = TransactionRow & {
  account_name: string;
  account_type: string | null;
  category: string | null;
  category_kind: CategoryKind | null;
  /** Your own tax tag, null when none is set. */
  tax_tag: string | null;
  receipt_count: number;
};

export interface ActivityReads {
  /** The newest `limit` transactions that match. */
  list(filter: ActivityFilter, limit: number): ActivityRow[];
}

export function activityReads(db: DatabaseSync) {
  return {
    list(filter, limit) {
      const { from, to, accountId, categoryId, q } = filter;
      const where = [];
      const params = [];
      if (from) {
        where.push('t.date >= ?');
        params.push(from);
      }
      if (to) {
        where.push('t.date <= ?');
        params.push(to);
      }
      if (accountId) {
        where.push('t.account_id = ?');
        params.push(accountId);
      }
      // A split transaction is in a category if one of its parts is.
      if (categoryId) {
        where.push(`(t.category_id = ? AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id)
      OR EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id AND s.category_id = ?))`);
        params.push(categoryId, categoryId);
      }
      if (q) {
        where.push("(t.name LIKE ? OR COALESCE(t.merchant_name, '') LIKE ?)");
        params.push(`%${q}%`, `%${q}%`);
      }
      const sql = `
    SELECT t.*, a.name AS account_name, a.type AS account_type, c.name AS category, c.kind AS category_kind,
      x.tag AS tax_tag,
      (SELECT COUNT(*) FROM receipts r WHERE r.transaction_id = t.transaction_id) AS receipt_count
    FROM transactions t JOIN accounts a USING (account_id)
    LEFT JOIN categories c ON c.id = t.category_id
    LEFT JOIN tax_tags x ON x.transaction_id = t.transaction_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY t.date DESC, t.transaction_id LIMIT ?`;
      return rows<ActivityRow>(db.prepare(sql).all(...params, limit));
    },
  } satisfies ActivityReads;
}
