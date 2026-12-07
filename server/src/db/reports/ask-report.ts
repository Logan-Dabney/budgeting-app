// The Ask report. Read-only. The search and breakdown build their SQL on each
// call from the filters given; every value is bound by name, never written into
// the SQL, and the grouping column comes from a fixed list.
import type { DatabaseSync } from 'node:sqlite';
import type { IReadonlyAskReport } from '../interfaces/ask-report.ts';
import type {
  AskSearchFilter,
  AskSearchResult,
  AskSearchRow,
  AskBreakdownRow,
  AskAccount,
} from '../types/ask-report.ts';
import { Statement } from '../statement.ts';

const GROUP_COLUMNS: Record<string, string> = {
  category: 'c.name',
  merchant: 'COALESCE(t.merchant_name, t.name)',
  month: 'substr(t.date, 1, 7)',
};

export class AskReport implements IReadonlyAskReport {
  #db: DatabaseSync;
  #accounts: Statement<[], AskAccount>;

  constructor(db: DatabaseSync) {
    this.#db = db;
    this.#accounts = new Statement(
      db,
      `SELECT a.name, a.type, a.subtype, a.balance_current AS balance, a.interest_rate,
        i.institution_name AS institution, i.kind = 'manual' AS entered_by_hand
      FROM accounts a JOIN items i USING (item_id) ORDER BY i.institution_name, a.name`,
    );
  }

  getMatchingLinesNewestFirst(filter: AskSearchFilter, limit: number): AskSearchResult {
    const where: string[] = [];
    const values: Record<string, string | number> = {};
    if (filter.from != null) {
      where.push('t.date >= :from');
      values.from = filter.from;
    }
    if (filter.to != null) {
      where.push('t.date <= :to');
      values.to = filter.to;
    }
    if (filter.text != null) {
      where.push("(t.name LIKE :words OR COALESCE(t.merchant_name, '') LIKE :words)");
      values.words = `%${filter.text}%`;
    }
    if (filter.category != null) {
      where.push('c.name = :category COLLATE NOCASE');
      values.category = filter.category;
    }
    if (filter.minAmount != null) {
      where.push('t.amount >= :minAmount');
      values.minAmount = filter.minAmount;
    }
    if (filter.maxAmount != null) {
      where.push('t.amount <= :maxAmount');
      values.maxAmount = filter.maxAmount;
    }
    const base = `FROM transaction_lines t JOIN accounts a USING (account_id) LEFT JOIN categories c ON c.id = t.category_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
    const agg = new Statement<typeof values, { n: number; total: number }>(
      this.#db,
      `SELECT COUNT(*) AS n, COALESCE(SUM(t.amount), 0) AS total ${base}`,
    ).get(values);
    const found = new Statement<typeof values, AskSearchRow>(
      this.#db,
      `SELECT t.date, COALESCE(t.merchant_name, t.name) AS merchant, t.name AS description, t.amount,
      c.name AS category, a.name AS account, t.pending,
      CASE WHEN t.split_id IS NULL THEN NULL ELSE t.total_amount END AS part_of_split_totaling
    ${base} ORDER BY t.date DESC, t.transaction_id LIMIT :limit`,
    ).all({ ...values, limit });
    return { n: agg.n, total: agg.total, rows: found };
  }

  getSpendingBreakdown(
    groupBy: string,
    from: string,
    to: string,
    category: string | null,
  ): AskBreakdownRow[] | undefined {
    // Own keys only, so a name like "constructor" is refused instead of reaching the SQL.
    const key = Object.hasOwn(GROUP_COLUMNS, groupBy) ? GROUP_COLUMNS[groupBy] : undefined;
    if (!key) return undefined;
    const values: Record<string, string> = { from, to };
    let extra = '';
    if (category != null) {
      extra = ' AND c.name = :category COLLATE NOCASE';
      values.category = category;
    }
    return new Statement<typeof values, AskBreakdownRow>(
      this.#db,
      `SELECT ${key} AS name, ROUND(SUM(t.amount), 2) AS spent, COUNT(DISTINCT t.transaction_id) AS transactions
    FROM transaction_lines t JOIN categories c ON c.id = t.category_id
    WHERE c.kind = 'expense' AND t.date BETWEEN :from AND :to${extra}
    GROUP BY 1 ORDER BY ${groupBy === 'month' ? '1' : 'spent DESC'} LIMIT 100`,
    ).all(values);
  }

  getAccountsByInstitution(): AskAccount[] {
    return this.#accounts.all();
  }
}
