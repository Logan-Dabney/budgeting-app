// The Activity report. Read-only. The SQL is built per call from the filters
// given; every value is bound by name, never written into the SQL.
import type { IReadonlyActivityReport } from '../interfaces/activity-report.ts';
import type { MonthToCheck } from '../../../../shared/types/transactions.ts';
import type { ActivityFilter, ActivityRow } from '../types/activity-report.ts';
import { COUNTED_WHOLE, PAYS_BACK } from '../owed-sql.ts';
import { CARD_PAYMENT_CODE } from '../../config/constants.ts';
import { parseAmountSearch } from '../../utils/money.ts';
import { BaseReport } from './base-report.ts';

// Matches the words searched for, anywhere in the text.
const WORDS = "LIKE :words ESCAPE '\\'";

// A shop you've settled: every one of its transactions you sorted by hand, split or said is right is in the
// same category, for a split each of its parts. Saying who owes you for one picks no category by itself. One that goes to several (Amazon) is never settled. What
// was there when the list to check was added counts as said to be right (migration 0014).
const SETTLED_SHOPS = `SELECT LOWER(COALESCE(d.merchant_name, d.name)) AS shop, MIN(COALESCE(p.category_id, d.category_id))
  FROM transactions d LEFT JOIN transaction_splits p ON p.transaction_id = d.transaction_id
  WHERE COALESCE(p.category_id, d.category_id) IS NOT NULL
    AND ((p.id IS NOT NULL AND (p.category_id IS NOT d.category_id OR NOT EXISTS (
        SELECT 1 FROM transaction_splits o WHERE o.transaction_id = d.transaction_id AND o.owed_by IS NOT NULL)))
      OR d.category_source = 'user' OR d.checked_category_id = d.category_id)
  GROUP BY shop HAVING shop <> '' AND COUNT(DISTINCT COALESCE(p.category_id, d.category_id)) = 1`;

// A card payment sorted into Transfers, seen from the bank account or from the card.
const CARD_PAYMENT = `EXISTS (SELECT 1 FROM categories k JOIN accounts ka ON ka.account_id = t.account_id
  WHERE k.id = t.category_id AND k.kind = 'transfer'
    AND (COALESCE(t.plaid_category_detailed, '') = '${CARD_PAYMENT_CODE}'
      OR (COALESCE(ka.type, '') = 'credit' AND t.amount < 0)))`;

// The app couldn't place it, so there is nothing to take as settled.
const UNPLACED = `(t.category_id IS NULL OR t.category_id IN (SELECT id FROM categories WHERE name = 'Uncategorized'))`;

// To check: posted, and still in the category the app picked by itself, which you haven't said is right,
// or in none.
// One you or your rules sorted isn't, nor is a split or owed one, whose parts you put somewhere yourself,
// a card payment, or one from a shop you've settled in that category.
const TO_CHECK = `t.category_source = 'plaid' AND t.pending = 0 AND t.hidden = 0
  AND (t.category_id IS NULL OR t.checked_category_id IS NOT t.category_id)
  AND (${UNPLACED} OR NOT (${CARD_PAYMENT}
    OR (LOWER(COALESCE(t.merchant_name, t.name)), t.category_id) IN (${SETTLED_SHOPS})))
  AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id)`;

export class ActivityReport extends BaseReport implements IReadonlyActivityReport {
  #toCheckByMonth = this.db.prepare<{ from: string; to: string }, MonthToCheck>(`
      SELECT substr(t.date, 1, 7) AS month, COUNT(*) AS count FROM transactions t
      WHERE t.date BETWEEN :from AND :to AND ${TO_CHECK} GROUP BY month ORDER BY month`);

  countToCheckByMonth(from: string, to: string): MonthToCheck[] {
    return this.#toCheckByMonth.all({ from, to });
  }

  getActivityNewestFirst(filter: ActivityFilter, limit: number): ActivityRow[] {
    const { from, to, accountId, categoryId, q, showHidden, toCheck } = filter;
    const where: string[] = showHidden ? [] : ['t.hidden = 0'];
    const values: Record<string, string | number> = { limit };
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
    // A split transaction is in a category if one of its parts is.
    if (categoryId) {
      where.push(`(t.category_id = :categoryId AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id)
      OR EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id AND s.category_id = :categoryId))`);
      values.categoryId = categoryId;
    }
    if (q) {
      const amount = parseAmountSearch(q);
      const inCents = (column: string) =>
        amount ? `OR CAST(ROUND(ABS(${column}) * 100) AS INTEGER) BETWEEN :amountFrom AND :amountTo` : '';
      // Of one with parts, only their categories count, as in the filter above.
      where.push(`(t.name ${WORDS} OR COALESCE(t.merchant_name, '') ${WORDS}
        OR COALESCE(n.display_name, '') ${WORDS} OR COALESCE(n.note, '') ${WORDS} ${inCents('t.amount')}
        OR (COALESCE(c.name, 'Uncategorized') ${WORDS}
          AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id))
        OR EXISTS (SELECT 1 FROM transaction_splits s LEFT JOIN categories sc ON sc.id = s.category_id
          WHERE s.transaction_id = t.transaction_id
            AND (s.owed_by ${WORDS} OR sc.name ${WORDS} ${inCents('s.amount')})))`);
      // A % or _ in the search is just that character.
      values.words = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
      if (amount) {
        values.amountFrom = amount.from;
        values.amountTo = amount.to;
      }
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
