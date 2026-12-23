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
  /** The month ('YYYY-MM') it started rolling over; null when it doesn't. */
  rollover_since: string | null;
};

/** Where one bank's history, or that of an account you added yourself, starts. */
export type HistoryStart = { name: string; first_date: string };

/** A rollover category's months before the one asked for, from its rollover_since month on. */
export type RolloverTotalsRow = {
  id: number;
  rollover_since: string;
  /** The category's usual budget, which months without their own budget use. */
  monthly_budget: number;
  /** Sum over those months that set their own budget of (that budget - monthly_budget). */
  budget_overrides: number;
  /** Sum of the transaction lines in it over those months (positive = money out). */
  net: number;
};
