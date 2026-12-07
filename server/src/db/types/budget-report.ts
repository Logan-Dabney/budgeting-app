// What the budget report returns (db/reports/budget-report.ts).
import type { CategoryKind } from '../../../../shared/types/categories.ts';

/** One category in one month. */
export type CategoryMonthRow = {
  id: number;
  name: string;
  kind: CategoryKind;
  sort_order: number;
  /** The month's own budget if one was set, else the category's usual one. */
  budget: number;
  /** Sum of the month's transaction lines in it (positive = money out). */
  net: number;
};
