// Monthly budget summaries, and a category's budget for one month.
import { lastDayOfMonth, monthBounds, monthOf, monthsBetween, shiftMonth } from '../../utils/dates.ts';
import { round2, roundUpToStep } from '../../utils/money.ts';
import { badRequest, notFound } from '../../utils/http-errors.ts';
import { FULL_MONTH_FIRST_DAY, PROJECTION_FIRST_DAY, SUGGESTED_BUDGET_ROUNDING } from '../../config/constants.ts';
import type { IReadonlyBudgetReport } from '../../db/interfaces/budget-report.ts';
import type { IReadonlyFundReport } from '../../db/interfaces/fund-report.ts';
import type { IMonthBudgetStore } from '../../db/interfaces/month-budget-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { IReadonlyHistoryLoadService } from '../accounts/interfaces/history-load-service.ts';
import type { ICategoryService } from '../transactions/interfaces/category-service.ts';
import type { IReadonlyForecastService } from '../planning/interfaces/forecast-service.ts';
import type { BudgetAmount, SuggestedBudgets } from '../../../../shared/types/budget.ts';
import type { IBudgetService } from './interfaces/budget-service.ts';
import type { MonthSummary, ShortestHistory } from './types/budget.ts';

export class BudgetService implements IBudgetService {
  #budgetReport: IReadonlyBudgetReport;
  #fundReport: IReadonlyFundReport;
  #monthBudgetStore: IMonthBudgetStore;
  #readonlyHistoryLoadService: IReadonlyHistoryLoadService;
  #categoryService: ICategoryService;
  #forecastService: IReadonlyForecastService;
  #transactionRunner: ITransactionRunner;

  constructor({
    budgetReport,
    fundReport,
    monthBudgetStore,
    readonlyHistoryLoadService,
    categoryService,
    forecastService,
    transactionRunner,
  }: {
    budgetReport: IReadonlyBudgetReport;
    fundReport: IReadonlyFundReport;
    monthBudgetStore: IMonthBudgetStore;
    readonlyHistoryLoadService: IReadonlyHistoryLoadService;
    categoryService: ICategoryService;
    forecastService: IReadonlyForecastService;
    transactionRunner: ITransactionRunner;
  }) {
    this.#budgetReport = budgetReport;
    this.#fundReport = fundReport;
    this.#monthBudgetStore = monthBudgetStore;
    this.#readonlyHistoryLoadService = readonlyHistoryLoadService;
    this.#categoryService = categoryService;
    this.#forecastService = forecastService;
    this.#transactionRunner = transactionRunner;
  }

  // What each rollover category carries into `month`: every budget since its rollover_since month
  // less what it spent in them (counted as the summary counts it), so each month's leftover or
  // overspending chains into the next. Worked out each time, never stored, so an edit to an old
  // transaction or budget shows up in every month after it.
  #getCarriedInto(month: string): Map<number, number> {
    const before = lastDayOfMonth(shiftMonth(month, -1));
    return new Map(
      this.#budgetReport.getRolloverTotalsBefore(month).map((r) => {
        const funded =
          this.#fundReport
            .getFundSpendingByCategory(`${r.rollover_since}-01`, before)
            .find((f) => f.category_id === r.id)?.amount ?? 0;
        const budgets = r.monthly_budget * monthsBetween(r.rollover_since, month) + r.budget_overrides;
        return [r.id, budgets - (r.net - funded)];
      }),
    );
  }

  // Budget, spending and what's left for every category in one month.
  // Spending paid from a sinking fund doesn't count against the budget (the
  // fund was saved up for it); it shows as from_funds instead.
  // A category that rolls over also has what it carried in from last month (`carried`, negative
  // when it went over), and `available` (budget + carried) is what `remaining` counts down from.
  // With `today`, today's month also gets `projected` (where it's heading) from PROJECTION_FIRST_DAY on.
  getMonthSummary(month: string, { today }: { today?: string } = {}): MonthSummary {
    const { from, to } = monthBounds(month);
    const categories = this.#budgetReport.getMonthCategoriesInDisplayOrder(from, to, month);
    const carriedInto = this.#getCarriedInto(month);

    // Spending assigned to funds, per category (it doesn't count against the budget).
    const fromFundsByCat = new Map(
      this.#fundReport.getFundSpendingByCategory(from, to).map((r) => [r.category_id, r.amount]),
    );
    let income = 0,
      spent = 0,
      budgeted = 0,
      fromFunds = 0,
      carriedIn = 0,
      rolledOver = 0;
    const rows = categories.map((c) => {
      const funded = c.kind === 'expense' ? (fromFundsByCat.get(c.id) ?? 0) : 0;
      // Plaid amounts are positive for money out, so income comes in negative.
      const amount = c.kind === 'income' ? -c.net : c.net - funded;
      if (c.kind === 'income') income += amount;
      const rollsOver = c.kind === 'expense' && c.rollover_since !== null && c.rollover_since <= month;
      const carried = rollsOver ? (carriedInto.get(c.id) ?? 0) : 0;
      if (c.kind === 'expense') {
        spent += amount;
        budgeted += c.budget;
        fromFunds += funded;
        carriedIn += carried;
        if (rollsOver) rolledOver += c.budget - amount;
      }
      return {
        id: c.id,
        name: c.name,
        kind: c.kind,
        budget: round2(c.budget),
        available: round2(c.budget + carried),
        spent: round2(amount),
        remaining: round2(c.budget + carried - amount),
        rollover_since: c.kind === 'expense' ? c.rollover_since : null,
        ...(rollsOver ? { carried: round2(carried) } : {}),
        ...(funded ? { from_funds: round2(funded) } : {}),
      };
    });
    const projected =
      today && monthOf(today) === month && Number(today.slice(8, 10)) >= PROJECTION_FIRST_DAY
        ? this.#forecastService.getMonthEndProjection(today, { income, spent })
        : undefined;
    return {
      month,
      from,
      to,
      income: round2(income),
      spent: round2(spent),
      budgeted: round2(budgeted),
      from_funds: round2(fromFunds),
      carried: round2(carriedIn),
      rolled_over: round2(rolledOver),
      uncategorized_in: round2(this.#budgetReport.getUncategorizedMoneyIn(from, to)),
      leftover: round2(income - spent),
      categories: rows,
      ...(projected ? { projected } : {}),
    };
  }

  // Each expense category's average spending over the `months` full months before today's, counted
  // the way the summary counts it (split parts in their categories, fund-paid spending left out),
  // rounded up to $5. Months before the first transaction's month don't count, so a new user's one
  // month of history isn't divided by three (a quiet month after it does). Categories with no
  // spending are left out.
  getSuggestedBudgets(today: string, months: number): SuggestedBudgets {
    if (this.#readonlyHistoryLoadService.isHistoryLoading()) return { months: 0, categories: [], loading: true };
    const current = this.getMonthSummary(monthOf(today));
    const first = this.getShortestHistory()?.first_full_month;
    const withHistory = Array.from({ length: months }, (_, i) => shiftMonth(monthOf(today), -(i + 1)))
      .filter((m) => first && m >= first)
      .map((m) => this.getMonthSummary(m));
    const categories = current.categories
      .filter((c) => c.kind === 'expense')
      .flatMap((c) => {
        const total = withHistory.reduce((sum, s) => sum + (s.categories.find((x) => x.id === c.id)?.spent ?? 0), 0);
        const average = withHistory.length ? total / withHistory.length : 0;
        if (average <= 0) return [];
        return [
          {
            category_id: c.id,
            name: c.name,
            budget: c.budget,
            average: round2(average),
            suggested: roundUpToStep(average, SUGGESTED_BUDGET_ROUNDING),
          },
        ];
      });
    return { months: withHistory.length, categories, loading: false };
  }

  // A month counts as full only from the last bank's start on. A card with 30 days of history beside
  // a bank with two years would otherwise make the months before it look cheap.
  getShortestHistory(): ShortestHistory | null {
    const last = this.#budgetReport
      .getHistoryStarts()
      .sort((a, b) => a.first_date.localeCompare(b.first_date))
      .at(-1);
    if (!last) return null;
    const month = monthOf(last.first_date);
    const startsFull = Number(last.first_date.slice(8)) <= FULL_MONTH_FIRST_DAY;
    return { ...last, first_full_month: startsFull ? month : shiftMonth(month, 1) };
  }

  // Each category's budget for `month` and every month after it (monthly_budget, plus `month`'s own,
  // so a month given its own budget earlier shows the new one too). Months before `month` keep the
  // budget they had (CategoryService.updateCategory writes it down). The budgets-from-spending
  // sheet and the category sheet's "every month" box both save through here. All or nothing.
  // Only from today's month: from a later one, the months it writes down would be out of reach of
  // a later change from this month; from an earlier one, it would rewrite the months between.
  setEveryMonthBudgets(month: string, budgets: unknown, { today }: { today: string }): MonthSummary {
    if (month !== monthOf(today)) throw badRequest('budgets for every month can only be set from this month');
    if (!Array.isArray(budgets) || budgets.length === 0) throw badRequest('budgets must be a list');
    const checked: BudgetAmount[] = budgets.map((b: unknown) => {
      const { category_id: id, amount } = (b ?? {}) as Record<string, unknown>;
      if (!Number.isInteger(id)) throw badRequest('each budget needs a category_id');
      if (typeof amount !== 'number' || !(amount >= 0) || !Number.isFinite(amount))
        throw badRequest('each amount must be 0 or more');
      return { category_id: id as number, amount: round2(amount) };
    });
    // Only spending categories have budgets.
    const kinds = new Map(this.getMonthSummary(month).categories.map((c) => [c.id, c.kind]));
    for (const b of checked) {
      const kind = kinds.get(b.category_id);
      if (!kind) throw notFound();
      if (kind !== 'expense') throw badRequest('only spending categories have budgets');
    }
    this.#transactionRunner.runInTransaction(() => {
      for (const b of checked) {
        this.#categoryService.updateCategory(b.category_id, { monthly_budget: b.amount }, { budgetFrom: month });
        this.#monthBudgetStore.upsertMonthBudget(month, b.category_id, b.amount);
      }
    });
    return this.getMonthSummary(month);
  }

  // A category's budget for one month; returns the month with it.
  setMonthBudget(month: string, categoryId: unknown, amount: number): MonthSummary {
    this.#monthBudgetStore.upsertMonthBudget(month, Number(categoryId), amount);
    return this.getMonthSummary(month);
  }
}
