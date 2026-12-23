// Sinking funds (domains/funds/fund-service.ts): what each fund has paid for, the spending behind
// a fund's activity list, and fund spending per category for the budget.
import type { FundSpentRow, FundSpendingRow, FundCategorySpending } from '../types/fund-report.ts';

export interface IReadonlyFundReport {
  /** Every fund that has paid for something, with the part on or after monthStart. */
  getFundSpentTotals(monthStart: string): FundSpentRow[];
  /** The newest `limit` lines paid from these funds. */
  getFundSpendingNewestFirst(fundIds: number[], limit: number): FundSpendingRow[];
  /** Spending paid from funds between two days (inclusive), per category. */
  getFundSpendingByCategory(from: string, to: string): FundCategorySpending[];
  /** What funds paid for on one credit card after its last payment (ever, when it has none). */
  getFundSpendingSinceCardPayment(accountId: string): number;
}
