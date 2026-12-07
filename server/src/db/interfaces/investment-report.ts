// The investments screen (domains/accounts/investment-service.ts investmentSummary): investment
// accounts and their holdings, and recent activity. Money in and out comes
// from the investment activity store.
import type { HoldingWithAccountName } from '../types/account-report.ts';
import type { InvestmentAccountRow, RecentInvestmentActivity } from '../types/investment-report.ts';

export interface IReadonlyInvestmentReport {
  /** Investment accounts with their connection, biggest balance first. */
  getInvestmentAccountsLargestFirst(): InvestmentAccountRow[];
  /** Holdings in investment accounts, with the account's name. */
  getInvestmentHoldings(): HoldingWithAccountName[];
  /** The 25 newest investment transactions. */
  getRecentInvestmentActivity(): RecentInvestmentActivity[];
}
