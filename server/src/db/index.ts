// The database: open it with openDatabase. On every start the tables are
// brought up to date from the SQL files in migrations/ (migrate.ts), then the
// views are made again (they go before a migration, which may rebuild a table they read) and the
// default rows are added. The stores and reports over it are built once, by
// buildStores (src/wiring.ts).
import type { DatabaseSync } from 'node:sqlite';
import { openConnection } from './connection.ts';
import { createViews } from './schema.ts';
import { runMigrations } from './migrate.ts';
import { Database } from './database.ts';
import { CategoryStore } from './stores/category-store.ts';
import { GoalStore } from './stores/goal-store.ts';
import type { ICategoryStore } from './interfaces/category-store.ts';
import type { IGoalStore } from './interfaces/goal-store.ts';
import { DEFAULT_CATEGORIES } from '../config/constants.ts';

export { transaction } from './connection.ts';

export function openDatabase(path: string): DatabaseSync {
  const db = openConnection(path);
  runMigrations(db);
  createViews(db);
  // Only the two stores the default rows need, for this step alone.
  const database = new Database(db);
  seedDefaults({ categoryStore: new CategoryStore(database), goalStore: new GoalStore(database) });
  return db;
}

// The rows a new database starts with: the default categories, then the
// emergency fund goal. Each is added only when none exists yet.
function seedDefaults({ categoryStore, goalStore }: { categoryStore: ICategoryStore; goalStore: IGoalStore }) {
  if (categoryStore.countCategories() === 0) {
    DEFAULT_CATEGORIES.forEach((c, i) =>
      categoryStore.insertCategory({ name: c.name, kind: c.kind, monthly_budget: 0, sort_order: i }),
    );
  }
  if (goalStore.countEmergencyFunds() === 0) {
    goalStore.insertEmergencyFund();
  }
}
