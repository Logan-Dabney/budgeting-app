// The categories table. Statements run inside whatever transaction the caller has open.
import type { CategoryKind } from '../../../../shared/types/categories.ts';
import type { ICategoryStore } from '../interfaces/category-store.ts';
import type { CategoryRow, NewCategory, CategoryName } from '../types/category.ts';
import type { Database } from '../database.ts';
import type { Statement } from '../statement.ts';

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

  constructor(db: Database) {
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
    this.#insert = db.prepare(`INSERT INTO categories (name, kind, monthly_budget, sort_order)
        VALUES (:name, :kind, :monthly_budget, :sort_order)`);
    this.#update =
      db.prepare(`UPDATE categories SET name = :name, kind = :kind, monthly_budget = :monthly_budget, sort_order = :sort_order
        WHERE id = :id`);
    this.#delete = db.prepare('DELETE FROM categories WHERE id = ?');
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
