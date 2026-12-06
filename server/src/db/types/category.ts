// Rows of the categories table: the budget categories.
import type { CategoryKind } from '../../../../shared/types/categories.ts';

/** A categories row. */
export type CategoryRow = {
  id: number;
  name: string;
  kind: CategoryKind;
  monthly_budget: number;
  sort_order: number;
};

/** A new category: every column but its id. */
export type NewCategory = Omit<CategoryRow, 'id'>;

/** A category's id and name. */
export type CategoryName = Pick<CategoryRow, 'id' | 'name'>;
