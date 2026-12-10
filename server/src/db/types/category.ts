// Rows of the categories table: the budget categories.
import type { CategoryKind } from '../../../../shared/types/categories.ts';

/** A categories row. */
export type CategoryRow = {
  id: number;
  name: string;
  kind: CategoryKind;
  monthly_budget: number;
  sort_order: number;
  /** The month ('YYYY-MM') its unspent budget started rolling over; null when it doesn't. */
  rollover_since: string | null;
};

/** A new category: every column but its id. Rollover starts off. */
export type NewCategory = Omit<CategoryRow, 'id' | 'rollover_since'>;

/** A category's id and name. */
export type CategoryName = Pick<CategoryRow, 'id' | 'name'>;
