// Ask (domains/ask/ask.ts): the reads behind the tools Claude can call, a transaction
// search, a spending breakdown and an overview of your accounts.
import type { AskSearchFilter, AskSearchResult, AskBreakdownRow, AskAccount } from '../types/ask-report.ts';

export interface IReadonlyAskReport {
  /** How many lines match and their sum, and the newest `limit` of them. */
  getMatchingLinesNewestFirst(filter: AskSearchFilter, limit: number): AskSearchResult;
  /**
   * Spending between two days grouped by 'category', 'merchant' or 'month', optionally in one
   * category (a name, any case); undefined for any other grouping.
   */
  getSpendingBreakdown(
    groupBy: string,
    from: string,
    to: string,
    category: string | null,
  ): AskBreakdownRow[] | undefined;
  /** Every account with its institution, by institution then name. */
  getAccountsByInstitution(): AskAccount[];
}
