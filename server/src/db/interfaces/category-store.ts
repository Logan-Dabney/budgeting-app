// The categories table: the category list, its edits (domains/transactions/category-service.ts)
// and the defaults a new database starts with (db/index.ts).
import type { CategoryKind } from '../../../../shared/types/categories.ts';
import type { CategoryRow, NewCategory, CategoryName } from '../types/category.ts';

export interface IReadonlyCategoryStore {
  hasCategory(id: number): boolean;
  getCategoryById(id: number): CategoryRow | undefined;
  /** Names are unique, so there is at most one. */
  getCategoryByName(name: string): CategoryRow | undefined;
  /** In the order the app shows them: sort_order, then name. */
  getCategoriesInDisplayOrder(): CategoryRow[];
  /** Ids and names in the order the app shows them; only one kind when `kind` is given. */
  getCategoryNamesInDisplayOrder(kind?: CategoryKind): CategoryName[];
  /** The highest sort_order in use, 0 when there are none. */
  getMaxSortOrder(): number;
  countCategories(): number;
}

export interface ICategoryStore extends IReadonlyCategoryStore {
  /** Returns the new category's id. */
  insertCategory(category: NewCategory): number;
  /** Saves every column of the category with this id. */
  updateCategory(category: CategoryRow): void;
  /** Its rules and month budgets go with it (foreign keys). */
  deleteCategory(id: number): void;
}
