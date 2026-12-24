// The investments report. Read-only: investment accounts with their
// connection, their holdings, and recent activity with account names.
import type { IReadonlyInvestmentReport } from '../interfaces/investment-report.ts';
import type { HoldingWithAccountName } from '../types/account-report.ts';
import type { InvestmentAccountRow, RecentInvestmentActivity } from '../types/investment-report.ts';
import { BaseReport } from './base-report.ts';

const IS_INVESTMENT_ACCOUNT = "(a.type IN ('investment', 'brokerage'))";

export class InvestmentReport extends BaseReport implements IReadonlyInvestmentReport {
  #accounts = this.db.prepare<[], InvestmentAccountRow>(`
      SELECT a.account_id, a.name, a.subtype, a.balance_current, a.updated_at, COALESCE(a.institution_name, i.institution_name) AS institution_name, i.kind
      FROM shared_accounts a JOIN items i USING (item_id) WHERE ${IS_INVESTMENT_ACCOUNT}
      ORDER BY a.balance_current DESC`);
  #holdings = this.db.prepare<[], HoldingWithAccountName>(`
      SELECT h.*, a.name AS account_name FROM holdings h JOIN shared_accounts a USING (account_id)
      WHERE ${IS_INVESTMENT_ACCOUNT}`);
  #recent = this.db.prepare<[], RecentInvestmentActivity>(`
      SELECT t.investment_transaction_id AS id, t.date, t.name, t.type, t.subtype, t.quantity, t.price, t.amount,
        t.ticker, a.name AS account_name
      FROM shared_investment_transactions t JOIN account_labels a USING (account_id)
      ORDER BY t.date DESC, t.investment_transaction_id LIMIT 25`);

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
