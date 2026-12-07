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
  category: string | null;
  category_kind: CategoryKind | null;
};
