// Monthly budget summaries, and a category's budget for one month.
import { monthBounds } from '../../utils/dates.ts';
import { round2 } from '../../utils/money.ts';
import type { Data } from '../../db/index.ts';
import type { IReadonlyBudgetReport } from '../../db/interfaces/budget-report.ts';
import type { IReadonlyFundReport } from '../../db/interfaces/fund-report.ts';
import type { IMonthBudgetStore } from '../../db/interfaces/month-budget-store.ts';
import type { IBudgetService } from './interfaces/budget-service.ts';
import type { MonthSummary } from './types/budget.ts';

export class BudgetService implements IBudgetService {
  #budgetReport: IReadonlyBudgetReport;
  #fundReport: IReadonlyFundReport;
  #monthBudgetStore: IMonthBudgetStore;

  constructor({
    budgetReport,
    fundReport,
    monthBudgetStore,
  }: {
    budgetReport: IReadonlyBudgetReport;
    fundReport: IReadonlyFundReport;
    monthBudgetStore: IMonthBudgetStore;
  }) {
    this.#budgetReport = budgetReport;
    this.#fundReport = fundReport;
    this.#monthBudgetStore = monthBudgetStore;
  }

  // Budget, spending and what's left for every category in one month.
  // Spending paid from a sinking fund doesn't count against the budget (the
  // fund was saved up for it); it shows as from_funds instead.
  getMonthSummary(month): MonthSummary {
    const { from, to } = monthBounds(month);
    const categories = this.#budgetReport.getMonthCategoriesInDisplayOrder(from, to, month);

    // Spending assigned to funds, per category (it doesn't count against the budget).
    const fromFundsByCat = new Map(
      this.#fundReport.getFundSpendingByCategory(from, to).map((r) => [r.category_id, r.amount]),
    );
    let income = 0,
      spent = 0,
      budgeted = 0,
      fromFunds = 0;
    const rows = categories.map((c) => {
      const funded = c.kind === 'expense' ? (fromFundsByCat.get(c.id) ?? 0) : 0;
      // Plaid amounts are positive for money out, so income comes in negative.
      const amount = c.kind === 'income' ? -c.net : c.net - funded;
      if (c.kind === 'income') income += amount;
      if (c.kind === 'expense') {
        spent += amount;
        budgeted += c.budget;
        fromFunds += funded;
      }
      return {
        id: c.id,
        name: c.name,
        kind: c.kind,
        budget: round2(c.budget),
        spent: round2(amount),
        remaining: round2(c.budget - amount),
        ...(funded ? { from_funds: round2(funded) } : {}),
      };
    });
    return {
      month,
      from,
      to,
      income: round2(income),
      spent: round2(spent),
      budgeted: round2(budgeted),
      from_funds: round2(fromFunds),
      leftover: round2(income - spent),
      categories: rows,
    };
  }

  // A category's budget for one month; returns the month with it.
  setMonthBudget(month, categoryId, amount): MonthSummary {
    this.#monthBudgetStore.upsertMonthBudget(month, Number(categoryId), amount);
    return this.getMonthSummary(month);
  }
}

/**
 * Temporary, until follow-up PR 13: mortgage payoff, retirement, Ask and the monthly report
 * still take the `data` bag, so they build the budget service from it for the call. The
 * services the server runs are built once in wiring.ts.
 */
export function buildLegacyBudgetService(data: Data): BudgetService {
  return new BudgetService({
    budgetReport: data.reports.budget,
    fundReport: data.reports.funds,
    monthBudgetStore: data.monthBudgets,
  });
}
