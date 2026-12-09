// Monthly budget summaries, and a category's budget for one month.
import { lastDayOfMonth, monthBounds, monthsBetween, shiftMonth } from '../../utils/dates.ts';
import { round2 } from '../../utils/money.ts';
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
  getMonthSummary(month: string): MonthSummary {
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
      leftover: round2(income - spent),
      categories: rows,
    };
  }

  // A category's budget for one month; returns the month with it.
  setMonthBudget(month: string, categoryId: unknown, amount: number): MonthSummary {
    this.#monthBudgetStore.upsertMonthBudget(month, Number(categoryId), amount);
    return this.getMonthSummary(month);
  }
}
