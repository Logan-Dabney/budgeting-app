// Adding, changing and deleting budget categories. CategoryService (../category-service.ts)
// fills this. It only writes, so it has one interface; the list comes from the category store.
import type { CategoryKind } from '../../../../../shared/types/categories.ts';
import type { CategoryRow } from '../../../db/types/category.ts';

export interface ICategoryService {
  /** 400 without a name or with an unknown kind. */
  createCategory(body?: { name?: string; kind?: CategoryKind; monthly_budget?: number | string }): CategoryRow;
  /** Changes only name, kind, monthly_budget and sort_order. 404 or 400. */
  updateCategory(id: unknown, body?: Record<string, unknown>): CategoryRow;
  /** Its transactions are sorted again and its split parts move to Uncategorized; returns its id. */
  deleteCategory(id: unknown): number;
}
