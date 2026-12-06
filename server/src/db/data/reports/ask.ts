// Ask (domains/ask/ask.ts): the reads behind the tools Claude can call, a transaction
// search, a spending breakdown and an overview. The search and breakdown build
// their SQL on each call from the filters given. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import { rows } from '../../rows.ts';

/** Search filters; null leaves one out. Values are already checked by the caller. */
export interface AskSearchFilter {
  from: string | null;
  to: string | null;
  /** Words in the description or merchant (trimmed). */
  text: string | null;
  /** A category name, any case (trimmed). */
  category: string | null;
  minAmount: number | null;
  maxAmount: number | null;
}

export interface AskSearchRow {
  date: string;
  merchant: string;
  description: string;
  amount: number;
  category: string | null;
  account: string;
  pending: number;
  /** The whole transaction's amount when this is a part of a split one. */
  part_of_split_totaling: number | null;
}

export interface AskBreakdownRow {
  name: string;
  spent: number;
  transactions: number;
}

export interface AskReads {
  /** How many lines match and their sum, and the newest `limit` of them. */
  search(filter: AskSearchFilter, limit: number): { n: number; total: number; rows: AskSearchRow[] };
  /**
   * Spending between two days grouped by 'category', 'merchant' or 'month', optionally in one
   * category (a name, any case); undefined for any other grouping.
   */
  breakdown(groupBy: string, from: string, to: string, category: string | null): AskBreakdownRow[] | undefined;
  accounts(): {
    name: string;
    type: string | null;
    subtype: string | null;
    balance: number | null;
    interest_rate: number | null;
    institution: string | null;
    entered_by_hand: number;
  }[];
  goals(): {
    name: string;
    target_amount: number | null;
    saved_amount: number;
    target_date: string | null;
    is_emergency_fund: number;
  }[];
}

export function askReads(db: DatabaseSync) {
  const accounts = db.prepare(
    `SELECT a.name, a.type, a.subtype, a.balance_current AS balance, a.interest_rate,
      i.institution_name AS institution, i.kind = 'manual' AS entered_by_hand
    FROM accounts a JOIN items i USING (item_id) ORDER BY i.institution_name, a.name`,
  );
  const goals = db.prepare('SELECT name, target_amount, saved_amount, target_date, is_emergency_fund FROM goals');

  return {
    search(filter, limit) {
      const where = [];
      const params = [];
      if (filter.from != null) {
        where.push('t.date >= ?');
        params.push(filter.from);
      }
      if (filter.to != null) {
        where.push('t.date <= ?');
        params.push(filter.to);
      }
      if (filter.text != null) {
        where.push("(t.name LIKE ? OR COALESCE(t.merchant_name, '') LIKE ?)");
        params.push(`%${filter.text}%`, `%${filter.text}%`);
      }
      if (filter.category != null) {
        where.push('c.name = ? COLLATE NOCASE');
        params.push(filter.category);
      }
      if (filter.minAmount != null) {
        where.push('t.amount >= ?');
        params.push(filter.minAmount);
      }
      if (filter.maxAmount != null) {
        where.push('t.amount <= ?');
        params.push(filter.maxAmount);
      }
      const base = `FROM transaction_lines t JOIN accounts a USING (account_id) LEFT JOIN categories c ON c.id = t.category_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
      const agg = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(t.amount), 0) AS total ${base}`).get(...params);
      const found = db
        .prepare(
          `SELECT t.date, COALESCE(t.merchant_name, t.name) AS merchant, t.name AS description, t.amount,
      c.name AS category, a.name AS account, t.pending,
      CASE WHEN t.split_id IS NULL THEN NULL ELSE t.total_amount END AS part_of_split_totaling
    ${base} ORDER BY t.date DESC, t.transaction_id LIMIT ?`,
        )
        .all(...params, limit);
      return { n: agg.n as number, total: agg.total as number, rows: rows<AskSearchRow>(found) };
    },
    breakdown(groupBy, from, to, category) {
      const columns = {
        category: 'c.name',
        merchant: 'COALESCE(t.merchant_name, t.name)',
        month: 'substr(t.date, 1, 7)',
      };
      // Own keys only, so a name like "constructor" is refused instead of reaching the SQL.
      const key = Object.hasOwn(columns, groupBy) ? columns[groupBy] : undefined;
      if (!key) return undefined;
      const params = [from, to];
      let extra = '';
      if (category != null) {
        extra = ' AND c.name = ? COLLATE NOCASE';
        params.push(category);
      }
      return rows<AskBreakdownRow>(
        db
          .prepare(
            `SELECT ${key} AS name, ROUND(SUM(t.amount), 2) AS spent, COUNT(DISTINCT t.transaction_id) AS transactions
    FROM transaction_lines t JOIN categories c ON c.id = t.category_id
    WHERE c.kind = 'expense' AND t.date BETWEEN ? AND ?${extra}
    GROUP BY 1 ORDER BY ${groupBy === 'month' ? '1' : 'spent DESC'} LIMIT 100`,
          )
          .all(...params),
      );
    },
    accounts: () => rows<ReturnType<AskReads['accounts']>[number]>(accounts.all()),
    goals: () => rows<ReturnType<AskReads['goals']>[number]>(goals.all()),
  } satisfies AskReads;
}
