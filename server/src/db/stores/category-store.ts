// The categories table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { CategoryKind } from '../../../../shared/types/categories.ts';
import type { ICategoryStore } from '../interfaces/category-store.ts';
import type { CategoryRow, NewCategory, CategoryName } from '../types/category.ts';
import { Statement } from '../statement.ts';

export class CategoryStore implements ICategoryStore {
  #exists: Statement<[id: number]>;
  #byId: Statement<[id: number], CategoryRow>;
  #byName: Statement<[name: string], CategoryRow>;
  #inDisplayOrder: Statement<[], CategoryRow>;
  #namesInDisplayOrder: Statement<{ kind: CategoryKind | null }, CategoryName>;
  #maxSortOrder: Statement<[], { m: number }>;
  #count: Statement<[], { n: number }>;
  #insert: Statement<NewCategory>;
  #update: Statement<CategoryRow>;
  #delete: Statement<[id: number]>;

  constructor(db: DatabaseSync) {
    this.#exists = new Statement(db, 'SELECT 1 FROM categories WHERE id = ?');
    this.#byId = new Statement(db, 'SELECT * FROM categories WHERE id = ?');
    this.#byName = new Statement(db, 'SELECT * FROM categories WHERE name = ?');
    this.#inDisplayOrder = new Statement(db, 'SELECT * FROM categories ORDER BY sort_order, name');
    // :kind is null for every kind.
    this.#namesInDisplayOrder = new Statement(
      db,
      'SELECT id, name FROM categories WHERE :kind IS NULL OR kind = :kind ORDER BY sort_order, name',
    );
    this.#maxSortOrder = new Statement(db, 'SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories');
    this.#count = new Statement(db, 'SELECT COUNT(*) AS n FROM categories');
    this.#insert = new Statement(
      db,
      `INSERT INTO categories (name, kind, monthly_budget, sort_order)
        VALUES (:name, :kind, :monthly_budget, :sort_order)`,
    );
    this.#update = new Statement(
      db,
      `UPDATE categories SET name = :name, kind = :kind, monthly_budget = :monthly_budget, sort_order = :sort_order
        WHERE id = :id`,
    );
    this.#delete = new Statement(db, 'DELETE FROM categories WHERE id = ?');
  }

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
    return this.#maxSortOrder.get().m;
  }

  countCategories(): number {
    return this.#count.get().n;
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
    });
  }

  deleteCategory(id: number): void {
    this.#delete.run(id);
  }
}
