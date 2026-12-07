// The fund_contributions table: money put in or taken out by hand
// (domains/funds/fund-service.ts), and what month ends put in (domains/budget/allocation-service.ts).
import type {
  FundContributionRow,
  NewFundContribution,
  FundContributionSummary,
  FundContributionTotal,
} from '../types/fund-contribution.ts';

export interface IReadonlyFundContributionStore {
  getFundContributionById(id: number): FundContributionRow | undefined;
  /** Per fund: everything put in, and what was put in from monthStart on. */
  getFundContributionTotals(monthStart: string): FundContributionTotal[];
  /** The newest `limit` contributions to these funds, newest first. */
  getFundContributionsNewestFirst(fundIds: number[], limit: number): FundContributionSummary[];
}

export interface IFundContributionStore extends IReadonlyFundContributionStore {
  /** Returns the new contribution's id. */
  insertFundContribution(contribution: NewFundContribution): number;
  deleteFundContribution(id: number): void;
  /** Takes back the contributions a month's leftover allocations made. */
  deleteMonthEndFundContributions(month: string): void;
}
