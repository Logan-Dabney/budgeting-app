// The transaction list the Activity screen shows: filtered by dates,
// account, category (a split counts if one of its parts is in it) and text,
// newest first, with tax tags, receipt counts, splits and funds filled in.
import { splitsFor } from './splits.js';
import { fundLabels } from './funds.js';
import { effectiveTaxTag } from './taxes.js';
import { round2 } from './money.js';

export const MAX_TRANSACTIONS = 2000;

export function listTransactions(db, query = {}) {
  const { from, to, account_id: accountId } = query;
  const limit = Math.min(Number(query.limit) || 200, MAX_TRANSACTIONS);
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
  const categoryId = query.category_id ? Number(query.category_id) : null;
  if (categoryId) {
    where.push(`(t.category_id = ? AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id)
      OR EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id AND s.category_id = ?))`);
    params.push(categoryId, categoryId);
  }
  if (query.q) {
    where.push("(t.name LIKE ? OR COALESCE(t.merchant_name, '') LIKE ?)");
    params.push(`%${query.q}%`, `%${query.q}%`);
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
  const rows = db.prepare(sql).all(...params, limit);
  const splits = splitsFor(
    db,
    rows.map((t) => t.transaction_id),
  );
  const funds = fundLabels(db);
  const fundOf = (id) => (id ? (funds.get(id)?.label ?? null) : null);
  return rows.map((t) => {
    const { tag, source } = effectiveTaxTag(t);
    const parts = (splits.get(t.transaction_id) ?? []).map((p) => ({ ...p, fund: fundOf(p.fund_id) }));
    t.fund = fundOf(t.fund_id);
    const out = { ...t, tax_tag: tag, tax_tag_source: source, tax_tag_set: t.tax_tag ?? null, splits: parts };
    // How much of it counts toward the category you filtered by.
    if (categoryId && parts.length) {
      out.category_amount = round2(
        parts.filter((s) => s.category_id === categoryId).reduce((sum, s) => sum + s.amount, 0),
      );
    }
    return out;
  });
}
