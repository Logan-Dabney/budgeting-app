// The Activity report. Read-only. The SQL is built per call from the filters
// given; every value is bound by name, never written into the SQL.
import type { IReadonlyActivityReport } from '../interfaces/activity-report.ts';
import type { MonthToCheck } from '../../../../shared/types/transactions.ts';
import type { ActivityFilter, ActivityRow } from '../types/activity-report.ts';
import { COUNTED_WHOLE, PAYS_BACK } from '../owed-sql.ts';
import {
  ACCOUNT_NAME,
  SEEN_ACCOUNT_ID,
  SEES_ACCOUNT,
  IS_SHARED_TRANSACTION,
  SEES_TRANSACTION,
} from '../privacy-sql.ts';
import { BaseReport } from './base-report.ts';

// To check: posted, and still in the category the app picked by itself, which you haven't said is right,
// or in none.
// One you or your rules sorted isn't, nor is a split or owed one, whose parts you put somewhere yourself.
const TO_CHECK = `t.category_source = 'plaid' AND t.pending = 0 AND t.hidden = 0
  AND (t.category_id IS NULL OR t.checked_category_id IS NOT t.category_id)
  AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id)`;

export class ActivityReport extends BaseReport implements IReadonlyActivityReport {
  #toCheckByMonth = this.db.prepare<{ from: string; to: string; viewerId: number }, MonthToCheck>(`
      SELECT substr(t.date, 1, 7) AS month, COUNT(*) AS count FROM transactions t JOIN accounts a USING (account_id)
      WHERE t.date BETWEEN :from AND :to AND ${TO_CHECK} AND ${SEES_TRANSACTION} GROUP BY month ORDER BY month`);

  countToCheckByMonth(from: string, to: string, viewerId: number): MonthToCheck[] {
    return this.#toCheckByMonth.all({ from, to, viewerId });
  }

  getActivityNewestFirst(filter: ActivityFilter, limit: number): ActivityRow[] {
    const { viewerId, from, to, accountId, personId, categoryId, q, showHidden, toCheck } = filter;
    const where: string[] = [SEES_TRANSACTION, ...(showHidden ? [] : ['t.hidden = 0'])];
    const values: Record<string, string | number | null> = { limit, viewerId };
    if (toCheck) where.push(TO_CHECK);
    if (from) {
      where.push('t.date >= :from');
      values.from = from;
    }
    if (to) {
      where.push('t.date <= :to');
      values.to = to;
    }
    if (accountId) {
      where.push('t.account_id = :accountId');
      values.accountId = accountId;
    }
    if (personId !== undefined) {
      where.push('a.person_id IS :personId');
      values.personId = personId;
    }
    // A split transaction is in a category if one of its parts is.
    if (categoryId) {
      where.push(`(t.category_id = :categoryId AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id)
      OR EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id AND s.category_id = :categoryId))`);
      values.categoryId = categoryId;
    }
    if (q) {
      where.push(`(t.name LIKE :words OR COALESCE(t.merchant_name, '') LIKE :words
        OR COALESCE(n.display_name, '') LIKE :words OR COALESCE(n.note, '') LIKE :words
        OR EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id AND s.owed_by LIKE :words))`);
      values.words = `%${q}%`;
    }
    const sql = `
    SELECT t.*, ${SEEN_ACCOUNT_ID} AS account_id, ${ACCOUNT_NAME} AS account_name,
      CASE WHEN ${SEES_ACCOUNT} THEN a.type END AS account_type, a.person_id AS account_person_id,
      a.private_from IS NOT NULL AS account_private,
      NOT ${IS_SHARED_TRANSACTION} AS only_you, c.name AS category, c.kind AS category_kind,
      x.tag AS tax_tag, n.note, n.display_name,
      (SELECT COUNT(*) FROM receipts r WHERE r.transaction_id = t.transaction_id AND r.deleted_at IS NULL) AS receipt_count,
      ROUND(${PAYS_BACK}, 2) AS pays_back, ${COUNTED_WHOLE} AS counted
    FROM transactions t JOIN accounts a USING (account_id) JOIN account_labels l USING (account_id)
    LEFT JOIN categories c ON c.id = t.category_id
    LEFT JOIN tax_tags x ON x.transaction_id = t.transaction_id
    LEFT JOIN transaction_notes n ON n.transaction_id = t.transaction_id
    WHERE ${where.join(' AND ')}
    ORDER BY t.date DESC, t.transaction_id LIMIT :limit`;
    return this.db.prepare<typeof values, ActivityRow>(sql).all(values);
  }
}
