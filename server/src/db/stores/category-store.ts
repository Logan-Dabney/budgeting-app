// The categories table. Statements run inside whatever transaction the caller has open.
import type { CategoryKind } from '../../../../shared/types/categories.ts';
import type { ICategoryStore } from '../interfaces/category-store.ts';
import type { CategoryRow, NewCategory, CategoryName } from '../types/category.ts';
import { BaseStore } from './base-store.ts';

export class CategoryStore extends BaseStore implements ICategoryStore {
  #exists = this.db.prepare<[id: number]>('SELECT 1 FROM categories WHERE id = ?');
  #byId = this.db.prepare<[id: number], CategoryRow>('SELECT * FROM categories WHERE id = ?');
  #byName = this.db.prepare<[name: string], CategoryRow>('SELECT * FROM categories WHERE name = ?');
  #inDisplayOrder = this.db.prepare<[], CategoryRow>('SELECT * FROM categories ORDER BY sort_order, name');
  // :kind is null for every kind.
  #namesInDisplayOrder = this.db.prepare<{ kind: CategoryKind | null }, CategoryName>(
    'SELECT id, name FROM categories WHERE :kind IS NULL OR kind = :kind ORDER BY sort_order, name',
  );
  #maxSortOrder = this.db.prepare<[], { m: number }>('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories');
  #count = this.db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM categories');
  #insert = this.db.prepare<NewCategory>(`INSERT INTO categories (name, kind, monthly_budget, sort_order)
        VALUES (:name, :kind, :monthly_budget, :sort_order)`);
  #update = this.db
    .prepare<CategoryRow>(`UPDATE categories SET name = :name, kind = :kind, monthly_budget = :monthly_budget, sort_order = :sort_order,
          rollover_since = :rollover_since
        WHERE id = :id`);
  #delete = this.db.prepare<[id: number]>('DELETE FROM categories WHERE id = ?');

  hasCategory(id: number): boolean {
    return Boolean(this.#exists.get(id));
  }

  getCategoryById(id: number): CategoryRow | undefined {
    return this.#byId.get(id);
  }

  getCategoryByName(name: string): CategoryRow | undefined {
    return this.#byName.get(name);
  }

  getCategoriesInDisplayOrder(): CategoryRow[] {
    return this.#inDisplayOrder.all();
  }

  getCategoryNamesInDisplayOrder(kind?: CategoryKind): CategoryName[] {
    return this.#namesInDisplayOrder.all({ kind: kind ?? null });
  }

  getMaxSortOrder(): number {
    return this.#maxSortOrder.getOrThrow().m;
  }

  countCategories(): number {
    return this.#count.getOrThrow().n;
  }

  insertCategory(category: NewCategory): number {
    const result = this.#insert.run({
      name: category.name,
      kind: category.kind,
      monthly_budget: category.monthly_budget,
      sort_order: category.sort_order,
    });
    return Number(result.lastInsertRowid);
  }

  updateCategory(category: CategoryRow): void {
    this.#update.run({
      id: category.id,
      name: category.name,
      kind: category.kind,
      monthly_budget: category.monthly_budget,
      sort_order: category.sort_order,
      rollover_since: category.rollover_since,
    });
  }

  deleteCategory(id: number): void {
    this.#delete.run(id);
  }
}
