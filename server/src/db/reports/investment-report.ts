// The investments report. Read-only: investment accounts with their
// connection, their holdings, and recent activity with account names.
import type { IReadonlyInvestmentReport } from '../interfaces/investment-report.ts';
import type { HoldingWithAccountName } from '../types/account-report.ts';
import type { InvestmentAccountRow, RecentInvestmentActivity } from '../types/investment-report.ts';
import type { Database } from '../database.ts';
import type { Statement } from '../statement.ts';

const IS_INVESTMENT_ACCOUNT = "(a.type IN ('investment', 'brokerage'))";

export class InvestmentReport implements IReadonlyInvestmentReport {
  #accounts: Statement<[], InvestmentAccountRow>;
  #holdings: Statement<[], HoldingWithAccountName>;
  #recent: Statement<[], RecentInvestmentActivity>;

  constructor(db: Database) {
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
    return this.#accounts.all();
  }

  getInvestmentHoldings(): HoldingWithAccountName[] {
    return this.#holdings.all();
  }

  getRecentInvestmentActivity(): RecentInvestmentActivity[] {
    return this.#recent.all();
  }
}
