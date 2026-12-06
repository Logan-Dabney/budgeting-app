// The categories table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { CategoryKind } from '../../../../shared/types/categories.ts';
import type { ICategoryStore } from '../interfaces/category-store.ts';
import type { CategoryRow, NewCategory, CategoryName } from '../types/category.ts';
import { row, rows } from '../rows.ts';

export class CategoryStore implements ICategoryStore {
  #exists: StatementSync;
  #byId: StatementSync;
  #byName: StatementSync;
  #inDisplayOrder: StatementSync;
  #namesInDisplayOrder: StatementSync;
  #maxSortOrder: StatementSync;
  #count: StatementSync;
  #insert: StatementSync;
  #update: StatementSync;
  #delete: StatementSync;

  constructor(db: DatabaseSync) {
    this.#exists = db.prepare('SELECT 1 FROM categories WHERE id = ?');
    this.#byId = db.prepare('SELECT * FROM categories WHERE id = ?');
    this.#byName = db.prepare('SELECT * FROM categories WHERE name = ?');
    this.#inDisplayOrder = db.prepare('SELECT * FROM categories ORDER BY sort_order, name');
    // :kind is null for every kind.
    this.#namesInDisplayOrder = db.prepare(
      'SELECT id, name FROM categories WHERE :kind IS NULL OR kind = :kind ORDER BY sort_order, name',
    );
    this.#maxSortOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories');
    this.#count = db.prepare('SELECT COUNT(*) AS n FROM categories');
    this.#insert = db.prepare(
      `INSERT INTO categories (name, kind, monthly_budget, sort_order)
        VALUES (:name, :kind, :monthly_budget, :sort_order)`,
    );
    this.#update = db.prepare(
      `UPDATE categories SET name = :name, kind = :kind, monthly_budget = :monthly_budget, sort_order = :sort_order
        WHERE id = :id`,
    );
    this.#delete = db.prepare('DELETE FROM categories WHERE id = ?');
  }

  hasCategory(id: number): boolean {
    return Boolean(this.#exists.get(id));
  }

  getCategoryById(id: number): CategoryRow | undefined {
    return row<CategoryRow>(this.#byId.get(id));
  }

  getCategoryByName(name: string): CategoryRow | undefined {
    return row<CategoryRow>(this.#byName.get(name));
  }

  getCategoriesInDisplayOrder(): CategoryRow[] {
    return rows<CategoryRow>(this.#inDisplayOrder.all());
  }

  getCategoryNamesInDisplayOrder(kind?: CategoryKind): CategoryName[] {
    return rows<CategoryName>(this.#namesInDisplayOrder.all({ kind: kind ?? null }));
  }

  getMaxSortOrder(): number {
    return this.#maxSortOrder.get().m as number;
  }

  countCategories(): number {
    return this.#count.get().n as number;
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
