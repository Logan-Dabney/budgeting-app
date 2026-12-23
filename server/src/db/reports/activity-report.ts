// The Activity report. Read-only. The SQL is built per call from the filters
// given; every value is bound by name, never written into the SQL.
import type { IReadonlyActivityReport } from '../interfaces/activity-report.ts';
import type { ActivityFilter, ActivityRow } from '../types/activity-report.ts';
import { COUNTED_WHOLE, PAYS_BACK } from '../owed-sql.ts';
import { BaseReport } from './base-report.ts';

export class ActivityReport extends BaseReport implements IReadonlyActivityReport {
  getActivityNewestFirst(filter: ActivityFilter, limit: number): ActivityRow[] {
    const { from, to, accountId, categoryId, q, showHidden } = filter;
    const where: string[] = showHidden ? [] : ['t.hidden = 0'];
    const values: Record<string, string | number> = { limit };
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
    SELECT t.*, a.name AS account_name, a.type AS account_type, c.name AS category, c.kind AS category_kind,
      x.tag AS tax_tag, n.note, n.display_name,
      (SELECT COUNT(*) FROM receipts r WHERE r.transaction_id = t.transaction_id AND r.deleted_at IS NULL) AS receipt_count,
      ROUND(${PAYS_BACK}, 2) AS pays_back, ${COUNTED_WHOLE} AS counted
    FROM transactions t JOIN accounts a USING (account_id)
    LEFT JOIN categories c ON c.id = t.category_id
    LEFT JOIN tax_tags x ON x.transaction_id = t.transaction_id
    LEFT JOIN transaction_notes n ON n.transaction_id = t.transaction_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY t.date DESC, t.transaction_id LIMIT :limit`;
    return this.db.prepare<typeof values, ActivityRow>(sql).all(values);
  }
}
