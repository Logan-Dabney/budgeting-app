// What the mortgage report returns (db/reports/mortgage-report.ts).
import type { AccountRow } from './account.ts';
import type { LinkKind } from './link.ts';
import type { MortgageDetailsRow } from './mortgage-details.ts';
import type { MortgagePlanRow } from './mortgage-plan.ts';

/** A mortgage account with its connection and details. */
export type MortgageRow = AccountRow &
  Omit<MortgageDetailsRow, 'account_id' | 'updated_at'> & {
    item_kind: LinkKind;
    institution_name: string | null;
    details_updated_at: string | null;
  };

/** A payoff plan with its mortgage's name and balance. */
export type ActiveMortgagePlan = MortgagePlanRow & { name: string; balance_current: number | null };

/** Money leaving one of your own accounts that may be a mortgage payment. */
export type PaymentCandidate = {
  transaction_id: string;
  date: string;
  name: string;
  merchant_name: string | null;
  amount: number;
  plaid_category_detailed: string | null;
  account_name: string;
};
