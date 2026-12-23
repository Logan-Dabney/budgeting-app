// What the owed report returns beyond the shared types (db/reports/owed-report.ts).
import type { CategoryKind } from '../../../../shared/types/categories.ts';

/** An open owed part beside a payment that could be linked to it. */
export type OwedPartWithMoneyIn = {
  split_id: number;
  owed_by: string;
  charge_name: string;
  charge_date: string;
  remaining: number;
  transaction_id: string;
  payment_name: string;
  payment_date: string;
  /** The whole payment, as a positive number. */
  payment_amount: number;
  account_name: string;
  account_type: string | null;
  category_kind: CategoryKind | null;
  /** All the payment is called: your name for it, the merchant's and the bank's. */
  payment_words: string;
  /** How much of the payment doesn't pay anything back yet. */
  unused: number;
};
