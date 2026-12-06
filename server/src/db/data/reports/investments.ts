// The investments screen (domains/accounts/investments.ts investmentSummary): investment
// accounts and their holdings, money in and out, and recent activity.
// Read-only.
import type { DatabaseSync } from 'node:sqlite';
import type { HoldingRow, ItemKind } from '../accounts.ts';
import { rows } from '../../rows.ts';

const isInvestmentAccount = "(a.type IN ('investment', 'brokerage'))";

export interface InvestmentAccountRow {
  account_id: string;
  name: string;
  subtype: string | null;
  balance_current: number | null;
  updated_at: string;
  institution_name: string | null;
  kind: ItemKind;
}

export interface InvestmentActivityRow {
  id: string;
  date: string;
  name: string;
  type: string | null;
  subtype: string | null;
  quantity: number | null;
  price: number | null;
  amount: number;
  ticker: string | null;
  account_name: string;
}

export interface InvestmentsReads {
  /** Investment accounts, biggest balance first. */
  accounts(): InvestmentAccountRow[];
  /** Holdings in investment accounts, with the account's name. */
  holdings(): (HoldingRow & { account_name: string })[];
  /** Dividends and interest from that day on, positive; null when none. */
  dividendsSince(date: string): number | null;
  /** Cash deposits and contributions from that day on, positive; null when none. */
  depositsSince(date: string): number | null;
  /** Cash withdrawals and distributions from that day on, positive; null when none. */
  withdrawalsSince(date: string): number | null;
  /** The 25 newest investment transactions. */
  recentActivity(): InvestmentActivityRow[];
}

export function investmentsReads(db: DatabaseSync) {
  const accounts = db.prepare(
    `
    SELECT a.account_id, a.name, a.subtype, a.balance_current, a.updated_at, i.institution_name, i.kind
    FROM accounts a JOIN items i USING (item_id) WHERE ${isInvestmentAccount}
    ORDER BY a.balance_current DESC`,
  );
  const holdings = db.prepare(
    `
    SELECT h.*, a.name AS account_name FROM holdings h JOIN accounts a USING (account_id)
    WHERE ${isInvestmentAccount}`,
  );
  // Plaid: amount is positive when cash leaves the account, so dividends are negative.
  const dividendsSince = db.prepare(
    `SELECT -SUM(amount) AS n FROM investment_transactions
      WHERE subtype IN ('dividend', 'qualified dividend', 'non-qualified dividend', 'interest') AND date >= ?`,
  );
  const depositsSince = db.prepare(
    `SELECT -SUM(amount) AS n FROM investment_transactions
      WHERE type = 'cash' AND subtype IN ('deposit', 'contribution') AND date >= ?`,
  );
  const withdrawalsSince = db.prepare(
    `SELECT SUM(amount) AS n FROM investment_transactions
      WHERE type = 'cash' AND subtype IN ('withdrawal', 'distribution') AND date >= ?`,
  );
  const recentActivity = db.prepare(
    `
    SELECT t.investment_transaction_id AS id, t.date, t.name, t.type, t.subtype, t.quantity, t.price, t.amount,
      t.ticker, a.name AS account_name
    FROM investment_transactions t JOIN accounts a USING (account_id)
    ORDER BY t.date DESC, t.investment_transaction_id LIMIT 25`,
  );

  return {
    accounts: () => rows<InvestmentAccountRow>(accounts.all()),
    holdings: () => rows<HoldingRow & { account_name: string }>(holdings.all()),
    dividendsSince: (date) => dividendsSince.get(date).n as number | null,
    depositsSince: (date) => depositsSince.get(date).n as number | null,
    withdrawalsSince: (date) => withdrawalsSince.get(date).n as number | null,
    recentActivity: () => rows<InvestmentActivityRow>(recentActivity.all()),
  } satisfies InvestmentsReads;
}
