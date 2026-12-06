// The transaction list the Activity screen shows: filtered by dates,
// account, category (a split counts if one of its parts is in it) and text,
// newest first, with tax tags, receipt counts, splits and funds filled in.
import { splitsFor } from './splits.js';
import { fundLabels } from './funds.js';
import { effectiveTaxTag } from './taxes.js';
import { round2 } from './utils/money.ts';
import { dataFor } from './db/index.ts';

export const MAX_TRANSACTIONS = 2000;

export function listTransactions(db, query = {}) {
  const { from, to, account_id: accountId } = query;
  // At least 1: SQLite reads LIMIT -1 as no limit at all.
  const limit = Math.max(1, Math.min(Number(query.limit) || 200, MAX_TRANSACTIONS));
  // A split transaction is in a category if one of its parts is.
  const categoryId = query.category_id ? Number(query.category_id) : null;
  const rows = dataFor(db).reports.activity.list({ from, to, accountId, categoryId, q: query.q }, limit);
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
