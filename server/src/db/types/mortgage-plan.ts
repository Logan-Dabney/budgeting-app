// Rows of the mortgage_plans table: extra payments you plan to make on a mortgage.

/** A mortgage_plans row. */
export type MortgagePlanRow = {
  account_id: string;
  extra_monthly: number;
  extra_annual: number;
  /** 1-12. */
  annual_month: number;
  /** JSON: [{ month: 'YYYY-MM', amount }]. */
  one_time: string;
  updated_at: string;
};

/** What saving a plan writes. */
export type MortgagePlanFields = Pick<MortgagePlanRow, 'extra_monthly' | 'extra_annual' | 'annual_month' | 'one_time'>;
