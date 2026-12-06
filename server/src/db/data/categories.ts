// Budget categories, the auto-rules that sort transactions into them, and
// budgets set for one month. Each kind of caller gets its own part: the
// category list and its edits, the rules, month budgets (set by hand or raised
// at month end), the defaults made on first start, and demo data. Statements
// run inside whatever transaction() the caller has open, as before.
import type { DatabaseSync } from 'node:sqlite';
import type { CategoryKind } from '../../../../shared/types/categories.ts';
import { row, rows } from '../rows.ts';

export type { CategoryKind };

/** A categories row. */
export interface CategoryRow {
  id: number;
  name: string;
  kind: CategoryKind;
  monthly_budget: number;
  sort_order: number;
}

/** A rules row: "if the merchant or description contains pattern, use category_id". */
export interface RuleRow {
  id: number;
  pattern: string;
  category_id: number;
  created_at: string;
  /** 'YYYY-MM-DD': only sorts transactions from this day on (null = past ones too). */
  starts_on: string | null;
  min_amount: number | null;
  max_amount: number | null;
  /** The sinking fund matching spending draws from. */
  fund_id: number | null;
}

/** Lookups by id, and the whole list. */
export interface CategoryLookups {
  exists(id: number): boolean;
  byId(id: number): CategoryRow | undefined;
  /** In the order the app shows them. */
  all(): CategoryRow[];
  /** Every category's id and name, for sorting by name. */
  names(): { id: number; name: string }[];
  /** Every expense category's id and name, in the order the app shows them. */
  expenseNames(): { id: number; name: string }[];
}

/** Adding, changing and deleting categories (domains/transactions/categorize.ts). */
export interface CategoryEditStore {
  /** The highest sort_order in use, 0 when there are none. */
  maxSortOrder(): number;
  /** Returns the new category's id. */
  insert(name: string, kind: CategoryKind, monthlyBudget: number, sortOrder: number): number;
  update(name: string, kind: CategoryKind, monthlyBudget: number, sortOrder: number, id: number): void;
  /** Its rules and month budgets go with it (foreign keys). */
  remove(id: number): void;
}

/** Auto-rules: the sorter, the rule editor and "remember this" (domains/transactions/categorize.ts, domains/funds/funds.ts, routes). */
export interface RulesStore {
  /** Every rule, newest first (the newest matching rule wins). */
  newestFirst(): RuleRow[];
  /** Rules that name a fund, newest first. */
  withFundNewestFirst(): RuleRow[];
  /** Every rule with its category's name, newest first. */
  withCategoryNewestFirst(): (RuleRow & { category: string })[];
  byId(id: number): RuleRow | undefined;
  /** Another rule with the same words (any case) and the same amount range. */
  sameAs(pattern: string, exceptId: number, minAmount: number | null, maxAmount: number | null): number | undefined;
  /** The rule for these words (any case) with no amount range. */
  plainFor(pattern: string): RuleRow | undefined;
  /** Returns the new rule's id. */
  insert(
    pattern: string,
    categoryId: number,
    minAmount: number | null,
    maxAmount: number | null,
    startsOn: string | null,
    fundId: number | null,
  ): number;
  update(
    pattern: string,
    categoryId: number,
    minAmount: number | null,
    maxAmount: number | null,
    startsOn: string | null,
    fundId: number | null,
    id: number,
  ): void;
  setFund(fundId: number, id: number): void;
  remove(id: number): void;
}

/** A category's budget for one month, over its usual monthly_budget (Budget tab, month end). */
export interface MonthBudgetsStore {
  /** Sets (or replaces) the month's budget for a category. */
  set(month: string, categoryId: number, amount: number): void;
  amount(month: string, categoryId: number): { amount: number } | undefined;
  /** The category's usual monthly budget. */
  usual(categoryId: number): { monthly_budget: number } | undefined;
  /** Takes amount back off a month's budget (undoing a month end). */
  lower(amount: number, month: string, categoryId: number): void;
}

/** The default categories made on first start (openDatabase in db/index.ts). */
export interface CategorySeedStore {
  count(): number;
  insert(name: string, kind: CategoryKind, sortOrder: number): void;
}

/** Demo mode (domains/demo/demo.ts). */
export interface DemoCategoriesStore {
  /** Sets a category's budget, unless it already has one. */
  setBudget(amount: number, name: string): void;
  transportation(): { id: number } | undefined;
  entertainment(): { id: number } | undefined;
  groceries(): { id: number } | undefined;
}

/** The categories a new database starts with (openDatabase adds them). */
export const DEFAULT_CATEGORIES: { name: string; kind: CategoryKind }[] = [
  { name: 'Income', kind: 'income' },
  { name: 'Housing', kind: 'expense' },
  { name: 'Utilities', kind: 'expense' },
  { name: 'Groceries', kind: 'expense' },
  { name: 'Dining Out', kind: 'expense' },
  { name: 'Transportation', kind: 'expense' },
  { name: 'Shopping', kind: 'expense' },
  { name: 'Health', kind: 'expense' },
  { name: 'Entertainment', kind: 'expense' },
  { name: 'Travel', kind: 'expense' },
  { name: 'Bills & Services', kind: 'expense' },
  { name: 'Uncategorized', kind: 'expense' },
  { name: 'Transfers', kind: 'transfer' },
];

export function categoriesData(db: DatabaseSync) {
  const exists = db.prepare('SELECT 1 FROM categories WHERE id = ?');
  const byId = db.prepare('SELECT * FROM categories WHERE id = ?');
  const all = db.prepare('SELECT * FROM categories ORDER BY sort_order, name');
  const names = db.prepare('SELECT id, name FROM categories');
  const expenseNames = db.prepare("SELECT id, name FROM categories WHERE kind = 'expense' ORDER BY sort_order, name");

  const maxSortOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories');
  const insert = db.prepare('INSERT INTO categories (name, kind, monthly_budget, sort_order) VALUES (?, ?, ?, ?)');
  const update = db.prepare(
    'UPDATE categories SET name = ?, kind = ?, monthly_budget = ?, sort_order = ? WHERE id = ?',
  );
  const remove = db.prepare('DELETE FROM categories WHERE id = ?');

  const rulesNewest = db.prepare('SELECT * FROM rules ORDER BY id DESC');
  const rulesWithFund = db.prepare('SELECT * FROM rules WHERE fund_id IS NOT NULL ORDER BY id DESC');
  const rulesWithCategory = db.prepare(
    `SELECT r.*, c.name AS category FROM rules r JOIN categories c ON c.id = r.category_id
    ORDER BY r.id DESC`,
  );
  const ruleById = db.prepare('SELECT * FROM rules WHERE id = ?');
  const ruleSame = db.prepare(
    `SELECT id FROM rules WHERE lower(pattern) = lower(?) AND id != ?
    AND min_amount IS ? AND max_amount IS ?`,
  );
  const rulePlain = db.prepare(
    `SELECT * FROM rules WHERE lower(pattern) = lower(?) AND min_amount IS NULL AND max_amount IS NULL`,
  );
  const ruleInsert = db.prepare(
    'INSERT INTO rules (pattern, category_id, min_amount, max_amount, starts_on, fund_id) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const ruleUpdate = db.prepare(
    'UPDATE rules SET pattern = ?, category_id = ?, min_amount = ?, max_amount = ?, starts_on = ?, fund_id = ? WHERE id = ?',
  );
  const ruleSetFund = db.prepare('UPDATE rules SET fund_id = ? WHERE id = ?');
  const ruleRemove = db.prepare('DELETE FROM rules WHERE id = ?');

  const monthBudgetSet = db.prepare(
    `INSERT INTO month_budgets (month, category_id, amount) VALUES (?, ?, ?)
      ON CONFLICT(month, category_id) DO UPDATE SET amount = excluded.amount`,
  );
  const monthBudgetAmount = db.prepare('SELECT amount FROM month_budgets WHERE month = ? AND category_id = ?');
  const usualBudget = db.prepare('SELECT monthly_budget FROM categories WHERE id = ?');
  const monthBudgetLower = db.prepare(
    'UPDATE month_budgets SET amount = amount - ? WHERE month = ? AND category_id = ?',
  );

  const seedCount = db.prepare('SELECT COUNT(*) AS n FROM categories');
  const seedInsert = db.prepare('INSERT INTO categories (name, kind, sort_order) VALUES (?, ?, ?)');

  const demoSetBudget = db.prepare('UPDATE categories SET monthly_budget = ? WHERE name = ? AND monthly_budget = 0');
  const demoTransportation = db.prepare("SELECT id FROM categories WHERE name = 'Transportation'");
  const demoEntertainment = db.prepare("SELECT id FROM categories WHERE name = 'Entertainment'");
  const demoGroceries = db.prepare("SELECT id FROM categories WHERE name = 'Groceries'");

  return {
    read: {
      exists: (id) => Boolean(exists.get(id)),
      byId: (id) => row<CategoryRow>(byId.get(id)),
      all: () => rows<CategoryRow>(all.all()),
      names: () => rows<{ id: number; name: string }>(names.all()),
      expenseNames: () => rows<{ id: number; name: string }>(expenseNames.all()),
    },
    edit: {
      maxSortOrder: () => maxSortOrder.get().m as number,
      insert: (name, kind, monthlyBudget, sortOrder) =>
        Number(insert.run(name, kind, monthlyBudget, sortOrder).lastInsertRowid),
      update: (name, kind, monthlyBudget, sortOrder, id) => void update.run(name, kind, monthlyBudget, sortOrder, id),
      remove: (id) => void remove.run(id),
    },
    rules: {
      newestFirst: () => rows<RuleRow>(rulesNewest.all()),
      withFundNewestFirst: () => rows<RuleRow>(rulesWithFund.all()),
      withCategoryNewestFirst: () => rows<RuleRow & { category: string }>(rulesWithCategory.all()),
      byId: (id) => row<RuleRow>(ruleById.get(id)),
      sameAs: (pattern, exceptId, minAmount, maxAmount) =>
        ruleSame.get(pattern, exceptId, minAmount, maxAmount)?.id as number | undefined,
      plainFor: (pattern) => row<RuleRow>(rulePlain.get(pattern)),
      insert: (pattern, categoryId, minAmount, maxAmount, startsOn, fundId) =>
        Number(ruleInsert.run(pattern, categoryId, minAmount, maxAmount, startsOn, fundId).lastInsertRowid),
      update(pattern, categoryId, minAmount, maxAmount, startsOn, fundId, id) {
        ruleUpdate.run(pattern, categoryId, minAmount, maxAmount, startsOn, fundId, id);
      },
      setFund: (fundId, id) => void ruleSetFund.run(fundId, id),
      remove: (id) => void ruleRemove.run(id),
    },
    monthBudgets: {
      set: (month, categoryId, amount) => void monthBudgetSet.run(month, categoryId, amount),
      amount: (month, categoryId) => row<{ amount: number }>(monthBudgetAmount.get(month, categoryId)),
      usual: (categoryId) => row<{ monthly_budget: number }>(usualBudget.get(categoryId)),
      lower: (amount, month, categoryId) => void monthBudgetLower.run(amount, month, categoryId),
    },
    seed: {
      count: () => seedCount.get().n as number,
      insert: (name, kind, sortOrder) => void seedInsert.run(name, kind, sortOrder),
    },
    demo: {
      setBudget: (amount, name) => void demoSetBudget.run(amount, name),
      transportation: () => row<{ id: number }>(demoTransportation.get()),
      entertainment: () => row<{ id: number }>(demoEntertainment.get()),
      groceries: () => row<{ id: number }>(demoGroceries.get()),
    },
  } satisfies {
    read: CategoryLookups;
    edit: CategoryEditStore;
    rules: RulesStore;
    monthBudgets: MonthBudgetsStore;
    seed: CategorySeedStore;
    demo: DemoCategoriesStore;
  };
}
