// The budget categories themselves: adding, changing and deleting them. The list is read
// straight from the category store.
import { badRequest, notFound } from '../../utils/http-errors.ts';
import { isMonth, monthOf, shiftMonth } from '../../utils/dates.ts';
import { round2 } from '../../utils/money.ts';
import { isPlainNumber, toNumberOrNull } from '../../utils/values.ts';
import { CATEGORY_KINDS } from '../../config/constants.ts';
import type { CategoryKind } from '../../../../shared/types/categories.ts';
import type { ICategoryStore } from '../../db/interfaces/category-store.ts';
import type { CategoryRow } from '../../db/types/category.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { ITransactionSplitStore } from '../../db/interfaces/transaction-split-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { IMonthBudgetStore } from '../../db/interfaces/month-budget-store.ts';
import type { ISharedCostService } from '../household/interfaces/shared-cost-service.ts';
import type { IRuleService } from './interfaces/rule-service.ts';
import type { ICategoryService } from './interfaces/category-service.ts';

const isCategoryKind = (kind: unknown): kind is CategoryKind =>
  typeof kind === 'string' && CATEGORY_KINDS.includes(kind);

/**
 * A monthly budget from a request, rounded to cents: 0 when left out or '', 400 when it isn't a
 * plain number 0 or more ('45O', '0x10', ' ', true).
 */
function checkMonthlyBudget(budget: unknown): number {
  const n = toNumberOrNull(budget);
  if (n === null) return 0;
  if (!isPlainNumber(budget) || !Number.isFinite(n) || n < 0)
    throw badRequest('monthly_budget must be a number, 0 or more');
  return round2(n);
}

/** The name and kind, once they check out. */
function checkCategory({ name, kind }: { name?: unknown; kind?: unknown }): { name: string; kind: CategoryKind } {
  if (typeof name !== 'string' || !name.trim()) throw badRequest('name is required');
  if (!isCategoryKind(kind)) throw badRequest(`kind must be one of ${CATEGORY_KINDS.join(', ')}`);
  return { name, kind };
}

export class CategoryService implements ICategoryService {
  #categoryStore: ICategoryStore;
  #transactionStore: ITransactionStore;
  #transactionSplitStore: ITransactionSplitStore;
  #ruleService: IRuleService;
  #sharedCostService: ISharedCostService;
  #monthBudgetStore: IMonthBudgetStore;
  #transactionRunner: ITransactionRunner;

  constructor({
    categoryStore,
    transactionStore,
    transactionSplitStore,
    ruleService,
    sharedCostService,
    monthBudgetStore,
    transactionRunner,
  }: {
    categoryStore: ICategoryStore;
    transactionStore: ITransactionStore;
    transactionSplitStore: ITransactionSplitStore;
    ruleService: IRuleService;
    sharedCostService: ISharedCostService;
    monthBudgetStore: IMonthBudgetStore;
    transactionRunner: ITransactionRunner;
  }) {
    this.#categoryStore = categoryStore;
    this.#monthBudgetStore = monthBudgetStore;
    this.#transactionStore = transactionStore;
    this.#transactionSplitStore = transactionSplitStore;
    this.#ruleService = ruleService;
    this.#sharedCostService = sharedCostService;
    this.#transactionRunner = transactionRunner;
  }

  #getCategory(id: unknown): CategoryRow | undefined {
    return this.#categoryStore.getCategoryById(Number(id));
  }

  createCategory({
    name,
    kind = 'expense',
    monthly_budget: budget = 0,
  }: { name?: string; kind?: CategoryKind; monthly_budget?: number | string } = {}): CategoryRow {
    const checked = checkCategory({ name, kind });
    const max = this.#categoryStore.getMaxSortOrder();
    const id = this.#categoryStore.insertCategory({
      name: checked.name.trim(),
      kind: checked.kind,
      monthly_budget: checkMonthlyBudget(budget),
      sort_order: max + 1,
    });
    return this.#getCategory(id)!; // the row just inserted
  }

  // Only name, kind, monthly_budget, sort_order and rollover_since can change. rollover_since is
  // the month rollover starts ('YYYY-MM') or null to turn it off; only spending categories roll
  // over, so changing the kind away from expense turns it off.
  // A month without its own budget uses the usual one, and a rollover category's carry adds up
  // every month's budget since rollover started. So when a spending category's usual budget
  // changes, each month before `budgetFrom` that has none gets the old one written down first:
  // earlier months keep the budget, the left or over and the carry they had. It goes back to the
  // first transaction's month (or rollover_since, if that's earlier); months before any data show
  // nothing anyway. All or nothing.
  updateCategory(id: unknown, body: Record<string, unknown>, { budgetFrom }: { budgetFrom: string }): CategoryRow {
    const cat = this.#getCategory(id);
    if (!cat) throw notFound();
    const next: Record<string, unknown> = { ...cat };
    for (const key of ['name', 'kind', 'monthly_budget', 'sort_order', 'rollover_since']) {
      if (body[key] !== undefined) next[key] = body[key];
    }
    const { name, kind } = checkCategory(next);
    if (next.rollover_since !== null && !isMonth(next.rollover_since))
      throw badRequest('rollover_since must be a month (YYYY-MM) or null');
    if (body.rollover_since && kind !== 'expense') throw badRequest('only spending categories roll over');
    if (kind !== 'expense' && this.#transactionSplitStore.hasOwedSplitInCategory(cat.id))
      throw badRequest(`${cat.name} has charges someone owes you for, so it has to stay a spending category`);
    const monthlyBudget = checkMonthlyBudget(next.monthly_budget);
    const rolloverSince = kind === 'expense' ? (next.rollover_since as string | null) : null;
    this.#transactionRunner.runInTransaction(() => {
      if (cat.kind === 'expense' && monthlyBudget !== cat.monthly_budget) {
        const first = this.#transactionStore.getFirstSharedTransactionDate();
        const starts = [first && monthOf(first), cat.rollover_since, rolloverSince].filter((m): m is string => !!m);
        const start = starts.sort()[0];
        for (let m = start; m && m < budgetFrom; m = shiftMonth(m, 1))
          this.#monthBudgetStore.insertMonthBudgetIfMissing(m, cat.id, cat.monthly_budget);
      }
      this.#categoryStore.updateCategory({
        id: cat.id,
        name: name.trim(),
        kind,
        monthly_budget: monthlyBudget,
        sort_order: Number(next.sort_order) || 0,
        rollover_since: rolloverSince,
      });
      // Of a split charge only the spending is shared, so its parts' kinds count.
      if (kind !== cat.kind) this.#sharedCostService.fitSharesToCharges();
    });
    return this.#getCategory(cat.id)!; // the row just read and updated
  }

  // Its transactions go back to automatic sorting, and split parts in it move
  // to Uncategorized. All or nothing.
  deleteCategory(id: unknown): number {
    const cat = this.#getCategory(id);
    if (!cat) throw notFound();
    if (cat.name === 'Uncategorized') throw badRequest('Uncategorized cannot be deleted');
    this.#transactionRunner.runInTransaction(() => {
      this.#categoryStore.deleteCategory(cat.id);
      this.#transactionStore.releaseCategoryPicksWithoutCategory();
      this.#transactionSplitStore.moveSplitsWithoutCategoryToUncategorized();
      this.#ruleService.categorizeAllTransactions();
      this.#sharedCostService.fitSharesToCharges();
    });
    return cat.id;
  }
}
