// The transaction list the Activity screen shows: filtered by dates,
// account, category (a split counts if one of its parts is in it) and text,
// newest first, with tax tags, receipt counts, splits and funds filled in.
import { splitsFor } from './splits.ts';
import { fundLabels } from '../funds/funds.ts';
import { effectiveTaxTag } from '../taxes/taxes.ts';
import { round2 } from '../../utils/money.ts';
import type { ActivityRow } from '../../db/types/activity-report.ts';
import type { Data } from '../../db/index.ts';

export const MAX_TRANSACTIONS = 2000;

/** The Activity list's query string. */
type ActivityQuery = {
  from?: string;
  to?: string;
  account_id?: string;
  limit?: number | string;
  category_id?: number | string;
  q?: string;
};

/** A row of the list, with what listTransactions fills in. */
type ActivityItem = ActivityRow & {
  fund?: string | null;
  tax_tag_source?: string;
  tax_tag_set?: string | null;
  splits?: unknown[];
  category_amount?: number;
};

export function listTransactions(data: Data, query: ActivityQuery = {}) {
  const { from, to, account_id: accountId } = query;
  // At least 1: SQLite reads LIMIT -1 as no limit at all.
  const limit = Math.max(1, Math.min(Number(query.limit) || 200, MAX_TRANSACTIONS));
  // A split transaction is in a category if one of its parts is.
  const categoryId = query.category_id ? Number(query.category_id) : null;
  const rows: ActivityItem[] = data.reports.activity.getActivityNewestFirst(
    { from, to, accountId, categoryId, q: query.q },
    limit,
  );
  const splits = splitsFor(
    data,
    rows.map((t) => t.transaction_id),
  );
  const funds = fundLabels(data);
  const fundOf = (id) => (id ? (funds.get(id)?.label ?? null) : null);
  return rows.map((t) => {
    const { tag, source } = effectiveTaxTag(t);
    const parts = (splits.get(t.transaction_id) ?? []).map((p) => ({ ...p, fund: fundOf(p.fund_id) }));
    t.fund = fundOf(t.fund_id);
    const out: ActivityItem = {
      ...t,
      tax_tag: tag,
      tax_tag_source: source,
      tax_tag_set: t.tax_tag ?? null,
      splits: parts,
    };
    // How much of it counts toward the category you filtered by.
    if (categoryId && parts.length) {
      out.category_amount = round2(
        parts.filter((s) => s.category_id === categoryId).reduce((sum, s) => sum + s.amount, 0),
      );
    }
    return out;
  });
}
