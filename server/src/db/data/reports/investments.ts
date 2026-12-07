// The investments screen (domains/accounts/investments.ts investmentSummary): investment
// accounts and their holdings, and recent activity. Read-only. Money in and out
// comes from the investment activity store.
import type { DatabaseSync } from 'node:sqlite';
import type { HoldingRow } from '../../types/holding.ts';
import type { LinkKind } from '../../types/link.ts';
import { rows } from '../../rows.ts';

const isInvestmentAccount = "(a.type IN ('investment', 'brokerage'))";

export interface InvestmentAccountRow {
  account_id: string;
  name: string;
  subtype: string | null;
  balance_current: number | null;
  updated_at: string;
  institution_name: string | null;
  kind: LinkKind;
}

export interface RecentInvestmentActivity {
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
  /** The 25 newest investment transactions. */
  recentActivity(): RecentInvestmentActivity[];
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
    recentActivity: () => rows<RecentInvestmentActivity>(recentActivity.all()),
  } satisfies InvestmentsReads;
}
