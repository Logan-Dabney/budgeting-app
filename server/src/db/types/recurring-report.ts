// What the recurring report returns (db/reports/recurring-report.ts).
import type { CategoryKind } from '../../../../shared/types/categories.ts';

export type RecurringCandidate = {
  transaction_id: string;
  account_id: string;
  date: string;
  name: string;
  merchant_name: string | null;
  amount: number;
  pending: number;
  /** The sinking fund that paid for all of it; null for a split one, whose parts can differ. */
  fund_id: number | null;
  category: string | null;
  category_kind: CategoryKind | null;
  account_type: string;
  /** 1 for a payment to a credit card; null when the bank gave no category. */
  is_card_payment: number | null;
  /** 1 when the account has an available balance, which already has pending money in and out in it. */
  pending_in_balance: number;
};
