// What the debt report returns (db/reports/debt-report.ts).
import type { LinkKind } from './link.ts';

export type DebtRow = {
  account_id: string;
  name: string;
  type: string;
  subtype: string | null;
  balance_current: number;
  /** APR in percent. */
  interest_rate: number | null;
  min_payment: number | null;
  next_payment_due: string | null;
  terms_source: 'plaid' | null;
  item_id: string;
  institution_name: string | null;
  item_kind: LinkKind;
  /** Mortgages only. */
  maturity_date: string | null;
  escrow_monthly: number | null;
};
