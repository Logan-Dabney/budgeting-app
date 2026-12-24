// Month end: the "where should my leftover money go" suggestions, and applying or undoing
// what you decided.
import { focusDebt } from '../planning/debt-service.ts';
import { flatFunds } from '../funds/fund-service.ts';
import { HttpError, badRequest } from '../../utils/http-errors.ts';
import {
  monthBounds,
  shiftMonth,
  monthName,
  monthNumber,
  monthsBetween,
  monthOf,
  shortDateWithYear,
} from '../../utils/dates.ts';
import { round2, formatMoneyAbs, formatMoneyWhole } from '../../utils/money.ts';
import type { IAllocationStore } from '../../db/interfaces/allocation-store.ts';
import type { IFundContributionStore } from '../../db/interfaces/fund-contribution-store.ts';
import type { IGoalStore } from '../../db/interfaces/goal-store.ts';
import type { IReadonlyCategoryStore } from '../../db/interfaces/category-store.ts';
import type { IMonthBudgetStore } from '../../db/interfaces/month-budget-store.ts';
import type { IReadonlyFundStore } from '../../db/interfaces/fund-store.ts';
import type { IReadonlyOwedReport } from '../../db/interfaces/owed-report.ts';
import type { IReadonlyMortgageReport } from '../../db/interfaces/mortgage-report.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { IReadonlyBudgetService } from './interfaces/budget-service.ts';
import type { IReadonlyBudgetSettingsService } from './interfaces/budget-settings-service.ts';
import type { ICategoryService } from '../transactions/interfaces/category-service.ts';
import type { IReadonlyFundService } from '../funds/interfaces/fund-service.ts';
import type { IReadonlyDebtService } from '../planning/interfaces/debt-service.ts';
import type { IAllocationService } from './interfaces/allocation-service.ts';
import type { AllocationRow, Raise } from '../../db/types/allocation.ts';
import type { MortgagePlan } from '../planning/types/mortgage-payoff.ts';
import type { Debt } from '../planning/types/debt.ts';
import type { MonthSummary } from './types/budget.ts';
import type { MonthOwed } from '../../../../shared/types/owed.ts';
import type { MonthEndDebt, MonthEndDebtSkip } from '../../../../shared/types/debt.ts';
import type {
  PlannedMortgageExtra,
  AllocationPlan,
  AllocationSuggestion,
  AllocationInput,
} from './types/allocation.ts';

// The month a fund's share of `month`'s leftover is for, and a raised budget starts: the one after it, or today's once that has passed.
function startMonth(month: string, today: string): string {
  const next = shiftMonth(month, 1);
  return next > monthOf(today) ? next : monthOf(today);
}

export class AllocationService implements IAllocationService {
  #allocationStore: IAllocationStore;
  #fundContributionStore: IFundContributionStore;
  #goalStore: IGoalStore;
  #readonlyCategoryStore: IReadonlyCategoryStore;
  #monthBudgetStore: IMonthBudgetStore;
  #readonlyFundStore: IReadonlyFundStore;
  #mortgageReport: IReadonlyMortgageReport;
  #owedReport: IReadonlyOwedReport;
  #budgetService: IReadonlyBudgetService;
  #categoryService: ICategoryService;
  #budgetSettingsService: IReadonlyBudgetSettingsService;
  #fundService: IReadonlyFundService;
  #debtService: IReadonlyDebtService;
  #transactionRunner: ITransactionRunner;

  constructor({
    allocationStore,
    fundContributionStore,
    goalStore,
    readonlyCategoryStore,
    monthBudgetStore,
    readonlyFundStore,
    mortgageReport,
    owedReport,
    budgetService,
    categoryService,
    budgetSettingsService,
    fundService,
    debtService,
    transactionRunner,
  }: {
    allocationStore: IAllocationStore;
    fundContributionStore: IFundContributionStore;
    goalStore: IGoalStore;
    readonlyCategoryStore: IReadonlyCategoryStore;
    monthBudgetStore: IMonthBudgetStore;
    readonlyFundStore: IReadonlyFundStore;
    mortgageReport: IReadonlyMortgageReport;
    owedReport: IReadonlyOwedReport;
    budgetService: IReadonlyBudgetService;
    categoryService: ICategoryService;
    budgetSettingsService: IReadonlyBudgetSettingsService;
    fundService: IReadonlyFundService;
    debtService: IReadonlyDebtService;
    transactionRunner: ITransactionRunner;
  }) {
    this.#allocationStore = allocationStore;
    this.#fundContributionStore = fundContributionStore;
    this.#goalStore = goalStore;
    this.#readonlyCategoryStore = readonlyCategoryStore;
    this.#monthBudgetStore = monthBudgetStore;
    this.#readonlyFundStore = readonlyFundStore;
    this.#mortgageReport = mortgageReport;
    this.#owedReport = owedReport;
    this.#budgetService = budgetService;
    this.#categoryService = categoryService;
    this.#budgetSettingsService = budgetSettingsService;
    this.#fundService = fundService;
    this.#debtService = debtService;
    this.#transactionRunner = transactionRunner;
  }

  // Average monthly spending over the `months` complete months before `month`.
  #getAverageSpending(month: string, months: number): number {
    const totals: number[] = [];
    for (let i = 1; i <= months; i++) {
      const s = this.#budgetService.getMonthSummary(shiftMonth(month, -i));
      if (s.spent > 0 || s.income > 0) totals.push(s.spent);
    }
    return totals.length ? totals.reduce((a, b) => a + b, 0) / totals.length : 0;
  }

  // The debt month end aims leftover at for `month`, from the saved strategy, and the debts it leaves out:
  // mortgages whose payoff plan already gets its extra, and debts under debtMinRate.
  #getMonthEndDebtChoice(
    month: string,
    today: string,
  ): {
    focus: (Debt & { rate: number }) | null;
    leftOut: MonthEndDebt['left_out'];
  } {
    const settings = this.#budgetSettingsService.getBudgetSettings();
    const planned = this.getPlannedMortgageExtras(month);
    const debts: Debt[] = [];
    const leftOut: MonthEndDebt['left_out'] = [];
    for (const d of this.#debtService.getDebts(today)) {
      const reason: MonthEndDebtSkip | null = planned.some((p) => p.account_id === d.account_id)
        ? 'own_payoff_plan'
        : (d.interest_rate ?? 0) < settings.debtMinRate
          ? 'below_min_rate'
          : null;
      if (reason) leftOut.push({ account_id: d.account_id, name: d.name, reason });
      else debts.push(d);
    }
    return { focus: focusDebt(debts, settings.debtStrategy), leftOut };
  }

  getMonthEndDebt(today: string): MonthEndDebt {
    // The Month end screen opens on last month, so that is the month being decided.
    const { focus, leftOut } = this.#getMonthEndDebtChoice(shiftMonth(monthOf(today), -1), today);
    return { debt: focus && { account_id: focus.account_id, name: focus.name }, left_out: leftOut };
  }

  /**
   * Extra mortgage payments your saved payoff plan (domains/planning/mortgage-payoff-service.ts) calls for in the
   * month after `month` (month end for November is decided in early December,
   * and the payment goes out in December).
   */
  getPlannedMortgageExtras(month: string): PlannedMortgageExtra[] {
    const next = shiftMonth(month, 1);
    const rows = this.#mortgageReport.getActiveMortgagePlans();
    return rows
      .map((r) => {
        const parts: PlannedMortgageExtra['parts'] = [];
        // Saved by the payoff plan (domains/planning/mortgage-payoff-service.ts) as this list.
        const oneTime: MortgagePlan['one_time'] = JSON.parse(r.one_time || '[]');
        if (r.extra_monthly > 0) parts.push({ amount: r.extra_monthly, what: 'extra each month' });
        if (r.extra_annual > 0 && r.annual_month === monthNumber(next))
          parts.push({ amount: r.extra_annual, what: 'yearly extra' });
        for (const o of oneTime) {
          if (o.month === next) parts.push({ amount: o.amount, what: 'one-time payment' });
        }
        const amount = round2(
          Math.min(
            // No balance counts as 0, as Math.min(null, ...) did.
            r.balance_current ?? 0,
            parts.reduce((s, p) => s + p.amount, 0),
          ),
        );
        return { account_id: r.account_id, name: r.name, amount, parts };
      })
      .filter((x) => x.amount > 0);
  }

  /**
   * Suggest where a month's leftover money should go. Order of priority:
   *  0. Top up sinking funds: next month's set-aside for each fund and group.
   *  1. Raise the budget, from next month on, for categories over budget three months in a row.
   *  2. Build the emergency fund (up to emergencyFundShare of the leftover).
   *  3. Make the extra mortgage payments your payoff plan calls for, then pay
   *     extra on debt at debtMinRate APR or more (up to debtShare of what's left),
   *     aimed at the debt your payoff plan (avalanche or snowball) works on first.
   *  4. Stay on pace for goals with a target date, soonest first.
   *  5. Split the rest between investing and savings.
   * Nothing moves money: these are suggestions you accept or edit.
   * The leftover leaves out what rollover categories keep for next month (summary.rolled_over):
   * their unspent money stays in them. Overspending in one is paid back from its next month, but
   * it isn't added back here: month end never suggests more than income minus spending.
   * A charge someone owes you a part of counts in full in its own month, because that money is
   * gone. What they pay counts in the month it comes in (or the charge's, if that is later), so
   * a finished month never changes. When the part's budget rolled over, or a fund paid for it, their
   * balance has the money back from the start, so what they pay isn't counted again. Nor is cash:
   * no account shows it.
   */
  suggestAllocations(month: string, { today }: { today: string }): AllocationPlan {
    const summary = this.#budgetService.getMonthSummary(month);
    const settings = this.#budgetSettingsService.getBudgetSettings();
    const suggestions: AllocationSuggestion[] = [];
    const { held_in_rollover: heldInRollover, ...rawOwed } = this.#owedReport.getMonthOwed(summary.from, summary.to);
    const owed: MonthOwed = {
      held_back: round2(rawOwed.held_back),
      paid_back: round2(rawOwed.paid_back),
      still_owed: round2(rawOwed.still_owed),
    };
    const kept = round2(summary.rolled_over - heldInRollover);
    const leftover = round2(summary.leftover - owed.held_back + owed.paid_back - Math.max(0, kept));
    let remaining = Math.floor(leftover);

    if (remaining <= 0) {
      return {
        summary,
        settings,
        leftover,
        owed,
        kept_in_rollover: Math.max(0, kept),
        suggestions,
        shortfall: this.#getShortfall(summary, owed, kept),
      };
    }

    const take = (amount: number) => {
      const a = Math.max(0, Math.min(Math.floor(amount), remaining));
      remaining -= a;
      return a;
    };

    // 0. Sinking funds: what each needs set aside for the month after this one.
    for (const f of this.#getFundSuggestions(month, today)) {
      const amount = take(f.amount);
      if (amount > 0) suggestions.push({ ...f, amount });
    }

    // 1. Categories over budget three months in a row (this one the last), against each month's
    // own budget: what a rollover category carried in doesn't count.
    const history = [0, -1, -2].map((d) => this.#budgetService.getMonthSummary(shiftMonth(month, d)));
    for (const cat of summary.categories.filter((c) => c.kind === 'expense' && c.budget > 0)) {
      const overages = history
        .map((h) => h.categories.find((c) => c.id === cat.id))
        .flatMap((c) => (c && c.spent > c.budget ? [round2(c.spent - c.budget)] : []));
      if (overages.length === history.length) {
        const avg = Math.ceil(overages.reduce((a, b) => a + b, 0) / overages.length);
        // Up to what this month needed: less when the budget was raised since, by hand or by a later plan.
        const usual = this.#getUsualBudget(cat.id);
        const amount = take(Math.min(avg, cat.budget + avg - usual));
        if (amount > 0) {
          suggestions.push({
            type: 'raise_budget',
            target_id: cat.id,
            label: `${cat.name} budget`,
            amount,
            reason: `Over budget three months in a row, by about ${formatMoneyWhole(avg)} on average.`,
            budget_now: usual,
            start_month_budget: this.#getOwnBudget(startMonth(month, today), cat.id),
          });
        }
      }
    }

    // 2. Emergency fund.
    const ef = this.#goalStore.getEmergencyFund();
    if (ef) {
      const avgSpend = this.#getAverageSpending(month, 3) || summary.spent;
      const target = ef.target_amount ?? Math.round(avgSpend * settings.emergencyFundMonths);
      const gap = target - ef.saved_amount;
      if (gap > 0) {
        const amount = take(Math.min(gap, remaining * settings.emergencyFundShare));
        if (amount > 0) {
          suggestions.push({
            type: 'goal',
            target_id: ef.id,
            label: ef.name,
            amount,
            reason: `${formatMoneyWhole(ef.saved_amount)} of a ${formatMoneyWhole(target)} target (${settings.emergencyFundMonths} months of spending).`,
          });
        }
      }
    }

    // 3a. Extra mortgage payments you planned on the Debt tab.
    const planned = this.getPlannedMortgageExtras(month);
    for (const p of planned) {
      const amount = take(p.amount);
      if (amount > 0) {
        suggestions.push({
          type: 'debt',
          target_id: p.account_id,
          label: `Extra payment on ${p.name}`,
          amount,
          reason: `From your mortgage payoff plan (${p.parts.map((x) => `${formatMoneyWhole(x.amount)} ${x.what}`).join(', ')}). Pay it as principal only.`,
        });
      }
    }

    // 3b. Debt with a meaningful interest rate (mortgages with a plan already got theirs).
    const { focus } = this.#getMonthEndDebtChoice(month, today);
    if (focus && remaining > 0) {
      const amount = take(Math.min(Math.ceil(focus.balance), remaining * settings.debtShare));
      if (amount > 0) {
        const why =
          settings.debtStrategy === 'snowball'
            ? `Smallest balance (${formatMoneyWhole(focus.balance)} owed), so it's gone soonest and its minimum frees up.`
            : `Highest interest rate (${focus.interest_rate}% APR, ${formatMoneyWhole(focus.balance)} owed), so each dollar saves the most interest.`;
        suggestions.push({
          type: 'debt',
          target_id: focus.account_id,
          label: `Pay down ${focus.name}`,
          amount,
          reason: why,
        });
      }
    }

    // 4. Goals with a deadline: what it takes each month to get there on time.
    const goals = this.#goalStore.getUnfinishedGoalsByTargetDate();
    for (const g of goals) {
      // The store returns only goals with a target above what's saved.
      const gap = (g.target_amount ?? 0) - g.saved_amount;
      // At least one month, the way fund plans count them.
      if (!g.target_date) continue;
      const perMonth = Math.ceil(gap / Math.max(1, monthsBetween(month, monthOf(g.target_date))));
      if (!perMonth) continue;
      const amount = take(perMonth);
      if (amount > 0) {
        suggestions.push({
          type: 'goal',
          target_id: g.id,
          label: g.name,
          amount,
          reason: `${formatMoneyWhole(Math.ceil(gap))} to go by ${shortDateWithYear(g.target_date)}, about ${formatMoneyWhole(perMonth)} a month.`,
        });
      }
    }

    // Open-ended goals (no date) share in the remainder with savings.
    const openGoal = goals.find((g) => !g.target_date);

    // 5. The rest.
    if (remaining > 0) {
      const invest = Math.floor(remaining * settings.investShare);
      const rest = remaining - invest;
      if (invest > 0) {
        suggestions.push({
          type: 'invest',
          target_id: null,
          label: 'Invest (e.g. Robinhood)',
          amount: take(invest),
          reason: `${Math.round(settings.investShare * 100)}% of what's left after the above.`,
        });
      }
      if (rest > 0) {
        suggestions.push(
          openGoal
            ? {
                type: 'goal',
                target_id: openGoal.id,
                label: openGoal.name,
                amount: take(rest),
                reason: 'The rest of the leftover, toward your goal.',
              }
            : {
                type: 'savings',
                target_id: null,
                label: 'Savings',
                amount: take(rest),
                reason: 'The rest of the leftover.',
              },
        );
      }
    }

    const applied = this.#allocationStore.getAllocationsForMonthInAppliedOrder(month);
    return { summary, settings, leftover, owed, kept_in_rollover: Math.max(0, kept), suggestions, applied };
  }

  // Why a month has nothing to divide up (its leftover, less what rollover categories keep and others owe you,
  // is under $1), and, only when spending was more than income, what to trim next month: the amount it was more by.
  // `kept` is what rollover categories keep, with every charge counted in full.
  #getShortfall(summary: MonthSummary, owed: MonthOwed, kept: number): NonNullable<AllocationPlan['shortfall']> {
    // Spending a sinking fund paid for isn't in `spent`, but it was still spending.
    const spentNothing = summary.spent === 0 && summary.from_funds === 0 && owed.held_back === 0;
    if (summary.income === 0 && spentNothing && owed.paid_back === 0) {
      return { amount: 0, message: 'No income or spending was recorded this month.' };
    }
    const stillOwed = owed.still_owed > 0 ? `${formatMoneyAbs(owed.still_owed)} is still owed to you` : null;
    // What your own spending left, before the part of your charges that others owe.
    const own = round2(summary.leftover + owed.paid_back);
    if (own < 0) {
      // Overruns of this month's own budget, not counting what rollover categories carried in.
      const over = summary.categories
        .filter((c) => c.kind === 'expense' && c.spent > c.budget)
        .map((c) => ({ name: c.name, over: round2(c.spent - c.budget) }))
        // Shown in whole dollars, so an overrun under 50 cents would read "$0".
        .filter((c) => Math.round(c.over) >= 1)
        .sort((a, b) => b.over - a.over)
        .slice(0, 3);
      const message = over.length
        ? `You spent more than you earned. The biggest overruns were ${over.map((c) => `${c.name} (${formatMoneyWhole(c.over)})`).join(', ')}.`
        : 'You spent more than you earned this month.';
      return { amount: round2(-own), message: stillOwed ? `${message} On top of that, ${stillOwed}.` : message };
    }
    const left = round2(own - owed.held_back);
    // Money left over, all of it kept in rollover categories: no overspending either.
    if (left >= 1 && kept >= 1) {
      const keeping = `Rollover categories are keeping ${formatMoneyWhole(kept)} for next month`;
      return {
        amount: 0,
        message:
          // Compared in whole dollars, as they're shown.
          (Math.round(kept) > Math.round(left)
            ? `${keeping}, more than the ${formatMoneyWhole(left)} left over.`
            : `${keeping}, which is all that was left over.`) + (stillOwed ? ` ${stillOwed}.` : ''),
      };
    }
    // There would have been something without what you paid for others.
    if (own >= 1 && owed.held_back > 0) {
      return {
        amount: 0,
        message: stillOwed
          ? `${stillOwed}, so there is nothing to divide up yet.`
          : `You paid ${formatMoneyAbs(owed.held_back)} for other people this month, so nothing was left over.`,
      };
    }
    // Under a dollar left over, or none.
    const message = 'You spent about what you earned, so nothing was left over.';
    return { amount: 0, message: stillOwed ? `${message} ${stillOwed}.` : message };
  }

  // Each fund's set-aside for the month after `month` (the leftover of a
  // finished month goes toward what's coming next), less anything already put in. For a month from
  // before last, what this month needs. The reason says which month it is.
  #getFundSuggestions(month: string, today: string): AllocationSuggestion[] {
    const planMonth = startMonth(month, today);
    const asOf = `${planMonth}-01` > today ? `${planMonth}-01` : today;
    const plan = flatFunds(this.#fundService.getFundPlan(asOf));
    const forMonth = `For ${monthName(planMonth)}:`;
    return plan
      .filter((f) => f.still_this_month > 0)
      .map((f) => ({
        type: 'fund',
        target_id: f.id,
        label: `${f.emoji || '🪣'} ${f.label}`,
        amount: Math.ceil(f.still_this_month),
        // Without a set amount, a fund only has something to save when it has a due date.
        reason:
          f.monthly_amount != null
            ? `${forMonth} your set amount of ${formatMoneyWhole(f.monthly_amount)} a month.`
            : f.past_due
              ? `${forMonth} it was due ${shortDateWithYear(f.next_due ?? '')} and still needs ${formatMoneyWhole(f.need)}.`
              : `${forMonth} ${formatMoneyWhole(f.balance)} of ${formatMoneyWhole(f.target_amount ?? 0)} saved, due ${shortDateWithYear(f.next_due ?? '')}: about ${formatMoneyWhole(f.monthly)} a month.`,
      }));
  }

  #getUsualBudget(categoryId: number): number {
    const category = this.#readonlyCategoryStore.getCategoryById(categoryId);
    if (!category) throw new Error(`No category ${String(categoryId)}`);
    return round2(category.monthly_budget);
  }

  // The budget `month` was given for itself, when it isn't the usual one. A month also has a budget of its
  // own, the same as the usual one, after the usual one was set from it on.
  #getOwnBudget(month: string, categoryId: number): number | undefined {
    const own = this.#monthBudgetStore.getMonthBudgetAmount(month, categoryId);
    return own === this.#getUsualBudget(categoryId) ? undefined : own;
  }

  // Raises a category's usual budget from `start` on, and returns the new one and the first month it
  // changed. A budget you gave `start` for itself stays.
  #raiseBudget(start: string, categoryId: number, amount: number): { raised_to: number; raised_from: string } {
    const keepsOwn = this.#getOwnBudget(start, categoryId) !== undefined;
    const hasBudget = this.#monthBudgetStore.getMonthBudgetAmount(start, categoryId) !== undefined;
    const raisedTo = round2(this.#getUsualBudget(categoryId) + amount);
    this.#categoryService.updateCategory(categoryId, { monthly_budget: raisedTo }, { budgetFrom: start });
    if (hasBudget && !keepsOwn) this.#monthBudgetStore.upsertMonthBudget(start, categoryId, raisedTo);
    return { raised_to: raisedTo, raised_from: keepsOwn ? shiftMonth(start, 1) : start };
  }

  // Takes a raise back, from the usual budget and the months up to today's that got it written down. A
  // budget you changed since stays as you set it, and so does what a raise after that change made.
  // Raises applied right on top of this one stay, that much lower.
  #undoRaise(raise: Raise, today: string): void {
    if (!this.#readonlyCategoryStore.getCategoryById(raise.target_id)) return; // deleted since
    const raised = [raise.raised_to];
    let latest = raise.raised_to;
    let changedBefore: string | null = null; // the month a raise after a change of yours starts
    for (const later of this.#allocationStore.getRaisesAfter(raise.id, raise.target_id)) {
      if (round2(later.raised_to - later.amount) !== latest) {
        changedBefore = later.raised_from;
        break;
      }
      latest = later.raised_to;
      raised.push(latest);
      this.#allocationStore.updateRaisedTo(later.id, round2(latest - raise.amount));
    }
    if (changedBefore === null && this.#getUsualBudget(raise.target_id) === latest)
      this.#categoryService.updateCategory(
        raise.target_id,
        { monthly_budget: round2(latest - raise.amount) },
        { budgetFrom: raise.raised_from },
      );
    for (let m = raise.raised_from; m <= monthOf(today); m = shiftMonth(m, 1)) {
      if (changedBefore !== null && m >= changedBefore) break;
      const budget = this.#monthBudgetStore.getMonthBudgetAmount(m, raise.target_id);
      if (budget !== undefined && raised.includes(budget))
        this.#monthBudgetStore.upsertMonthBudget(m, raise.target_id, round2(budget - raise.amount));
    }
  }

  // Record what you decided. Goals get credited and raised budgets start next month.
  applyAllocations(month: string, allocations: AllocationInput[], { today }: { today: string }): AllocationRow[] {
    monthBounds(month);
    // What's left over can still change until the month has ended.
    if (month >= monthOf(today)) throw badRequest(`${monthName(month)} isn't over yet`);
    const fundContributions = this.#fundContributionStore;
    const allocationStore = this.#allocationStore;
    const goals = this.#goalStore;
    const valid = ['goal', 'raise_budget', 'debt', 'invest', 'savings', 'fund'];
    for (const a of allocations) {
      if (!valid.includes(a.type)) throw badRequest(`Unknown allocation type ${a.type}`);
      if (!(Number(a.amount) > 0)) throw badRequest('Each amount must be more than 0');
      if (a.type === 'fund' && !this.#readonlyFundStore.hasFund(Number(a.target_id))) {
        throw badRequest('That sinking fund no longer exists');
      }
    }
    if (allocationStore.countAllocationsForMonth(month) > 0) {
      throw new HttpError(409, `Leftover for ${month} was already applied`);
    }
    this.#transactionRunner.runInTransaction(() => {
      for (const a of allocations) {
        const amount = Number(a.amount);
        // The goal's or category's id, as the app sends it. It isn't checked: one left out fails in
        // the store, as it always has.
        const targetId = a.target_id as number;
        const allocationId = allocationStore.insertAllocation({
          month,
          type: a.type,
          target_id: a.target_id ?? null,
          label: a.label || a.type,
          amount,
          ...(a.type === 'raise_budget' && this.#raiseBudget(startMonth(month, today), targetId, amount)),
        });
        if (a.type === 'fund') {
          // Lands on the 1st of the month its suggestion was for: it's that month's set-aside.
          fundContributions.insertFundContribution({
            fund_id: Number(a.target_id),
            date: `${startMonth(month, today)}-01`,
            amount,
            note: `From ${month} leftover`,
            allocation_id: allocationId,
          });
        } else if (a.type === 'goal') {
          goals.creditGoal(targetId, amount);
        }
      }
    });
    return allocationStore.getAllocationsForMonthInAppliedOrder(month);
  }

  // Undo a month's applied leftover (e.g. you changed your mind).
  undoAllocations(month: string, { today }: { today: string }): void {
    const next = shiftMonth(month, 1);
    const fundContributions = this.#fundContributionStore;
    const allocations = this.#allocationStore;
    const goals = this.#goalStore;
    const monthBudgets = this.#monthBudgetStore;
    this.#transactionRunner.runInTransaction(() => {
      // Newest first, so two raises of one category come off in turn.
      for (const a of allocations.getAllocationsForMonthInAppliedOrder(month).reverse()) {
        // A goal allocation saved without an id matched no goal, then and now.
        if (a.type === 'goal' && a.target_id != null) {
          goals.debitGoal(a.target_id, a.amount);
        } else if (a.type === 'raise_budget') {
          const raise = this.#allocationStore.getRaise(a.id);
          if (raise) this.#undoRaise(raise, today);
          else monthBudgets.lowerMonthBudget(next, a.target_id as number, a.amount);
        }
      }
      fundContributions.deleteMonthEndFundContributions(month);
      allocations.deleteAllocationsForMonth(month);
    });
  }
}
