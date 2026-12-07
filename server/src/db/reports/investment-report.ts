// The investments report. Read-only: investment accounts with their
// connection, their holdings, and recent activity with account names.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IReadonlyInvestmentReport } from '../interfaces/investment-report.ts';
import type { HoldingWithAccountName } from '../types/account-report.ts';
import type { InvestmentAccountRow, RecentInvestmentActivity } from '../types/investment-report.ts';
import { rows } from '../rows.ts';

const IS_INVESTMENT_ACCOUNT = "(a.type IN ('investment', 'brokerage'))";

export class InvestmentReport implements IReadonlyInvestmentReport {
  #accounts: StatementSync;
  #holdings: StatementSync;
  #recent: StatementSync;

  constructor(db: DatabaseSync) {
    this.#accounts = db.prepare(`
      SELECT a.account_id, a.name, a.subtype, a.balance_current, a.updated_at, i.institution_name, i.kind
      FROM accounts a JOIN items i USING (item_id) WHERE ${IS_INVESTMENT_ACCOUNT}
      ORDER BY a.balance_current DESC`);
    this.#holdings = db.prepare(`
      SELECT h.*, a.name AS account_name FROM holdings h JOIN accounts a USING (account_id)
      WHERE ${IS_INVESTMENT_ACCOUNT}`);
    this.#recent = db.prepare(`
      SELECT t.investment_transaction_id AS id, t.date, t.name, t.type, t.subtype, t.quantity, t.price, t.amount,
        t.ticker, a.name AS account_name
      FROM investment_transactions t JOIN accounts a USING (account_id)
      ORDER BY t.date DESC, t.investment_transaction_id LIMIT 25`);
  }

  getInvestmentAccountsLargestFirst(): InvestmentAccountRow[] {
    return rows<InvestmentAccountRow>(this.#accounts.all());
  }

  getInvestmentHoldings(): HoldingWithAccountName[] {
    return rows<HoldingWithAccountName>(this.#holdings.all());
  }

  getRecentInvestmentActivity(): RecentInvestmentActivity[] {
    return rows<RecentInvestmentActivity>(this.#recent.all());
  }
}
