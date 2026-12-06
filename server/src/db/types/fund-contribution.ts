// Rows of the fund_contributions table: money put into (or taken out of) a fund.

/** A fund_contributions row. allocation_id is set when it came from a month end. */
export type FundContributionRow = {
  id: number;
  fund_id: number;
  date: string;
  amount: number;
  note: string | null;
  allocation_id: number | null;
  created_at: string;
};

/** A new contribution: by hand (allocation_id null) or from a month end. */
export type NewFundContribution = Pick<FundContributionRow, 'fund_id' | 'date' | 'amount' | 'note' | 'allocation_id'>;

/** A contribution as a fund's activity list shows it. */
export type FundContributionSummary = Pick<
  FundContributionRow,
  'id' | 'fund_id' | 'date' | 'amount' | 'note' | 'allocation_id'
>;

/** Per fund: everything put in, and what was put in this month. */
export type FundContributionTotal = { fund_id: number; total: number; this_month: number };
