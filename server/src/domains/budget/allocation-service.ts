// Month end: the "where should my leftover money go" suggestions, and applying or undoing
// what you decided.
import { listDebts, focusDebt } from '../planning/debt.ts';
import { flatFunds, buildLegacyFundService } from '../funds/fund-service.ts';
import { HttpError, badRequest } from '../../utils/http-errors.ts';
import { monthBounds, shiftMonth, monthNumber } from '../../utils/dates.ts';
import { round2 } from '../../utils/money.ts';
import { buildLegacyBudgetService } from './budget-service.ts';
import { buildLegacyBudgetSettingsService } from './budget-settings-service.ts';
import type { Data } from '../../db/index.ts';
import type { IAllocationStore } from '../../db/interfaces/allocation-store.ts';
import type { IFundContributionStore } from '../../db/interfaces/fund-contribution-store.ts';
import type { IGoalStore } from '../../db/interfaces/goal-store.ts';
import type { IReadonlyCategoryStore } from '../../db/interfaces/category-store.ts';
import type { IMonthBudgetStore } from '../../db/interfaces/month-budget-store.ts';
import type { IReadonlyFundStore } from '../../db/interfaces/fund-store.ts';
import type { IReadonlyMortgageReport } from '../../db/interfaces/mortgage-report.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { IReadonlyBudgetService } from './interfaces/budget-service.ts';
import type { IReadonlyBudgetSettingsService } from './interfaces/budget-settings-service.ts';
import type { IReadonlyFundService } from '../funds/interfaces/fund-service.ts';
import type { IAllocationService } from './interfaces/allocation-service.ts';
import type { PlannedMortgageExtra, AllocationPlan } from './types/allocation.ts';

const money0 = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const niceDate = (d) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

function monthsUntil(month, date) {
  const [y1, m1] = month.split('-').map(Number);
  const [y2, m2] = date.split('-').map(Number);
  return Math.max(1, (y2 - y1) * 12 + (m2 - m1));
}

export class AllocationService implements IAllocationService {
  #allocationStore: IAllocationStore;
  #fundContributionStore: IFundContributionStore;
  #goalStore: IGoalStore;
  #readonlyCategoryStore: IReadonlyCategoryStore;
  #monthBudgetStore: IMonthBudgetStore;
  #readonlyFundStore: IReadonlyFundStore;
  #mortgageReport: IReadonlyMortgageReport;
  #budgetService: IReadonlyBudgetService;
  #budgetSettingsService: IReadonlyBudgetSettingsService;
  #fundService: IReadonlyFundService;
  #transactionRunner: ITransactionRunner;
  // Temporary: the debt list (listDebts in domains/planning/debt.ts) still takes the whole
  // `data` bag. It goes when follow-up PR 13 turns planning into services; nothing else here
  // reads it.
  #legacyData: Data;

  constructor({
    allocationStore,
    fundContributionStore,
    goalStore,
    readonlyCategoryStore,
    monthBudgetStore,
    readonlyFundStore,
    mortgageReport,
    budgetService,
    budgetSettingsService,
    fundService,
    transactionRunner,
    legacyData,
  }: {
    allocationStore: IAllocationStore;
    fundContributionStore: IFundContributionStore;
    goalStore: IGoalStore;
    readonlyCategoryStore: IReadonlyCategoryStore;
    monthBudgetStore: IMonthBudgetStore;
    readonlyFundStore: IReadonlyFundStore;
    mortgageReport: IReadonlyMortgageReport;
    budgetService: IReadonlyBudgetService;
    budgetSettingsService: IReadonlyBudgetSettingsService;
    fundService: IReadonlyFundService;
    transactionRunner: ITransactionRunner;
    /** Temporary, until PR 13: see the field above. */
    legacyData: Data;
  }) {
    this.#allocationStore = allocationStore;
    this.#fundContributionStore = fundContributionStore;
    this.#goalStore = goalStore;
    this.#readonlyCategoryStore = readonlyCategoryStore;
    this.#monthBudgetStore = monthBudgetStore;
    this.#readonlyFundStore = readonlyFundStore;
    this.#mortgageReport = mortgageReport;
    this.#budgetService = budgetService;
    this.#budgetSettingsService = budgetSettingsService;
    this.#fundService = fundService;
    this.#transactionRunner = transactionRunner;
    this.#legacyData = legacyData;
  }

  // Average monthly spending over the `months` complete months before `month`.
  #getAverageSpending(month, months) {
    const totals = [];
    for (let i = 1; i <= months; i++) {
      const s = this.#budgetService.getMonthSummary(shiftMonth(month, -i));
      if (s.spent > 0 || s.income > 0) totals.push(s.spent);
    }
    return totals.length ? totals.reduce((a, b) => a + b, 0) / totals.length : 0;
  }

  /**
   * Extra mortgage payments your saved payoff plan (domains/planning/payoff.ts) calls for in the
   * month after `month` (month end for November is decided in early December,
   * and the payment goes out in December).
   */
  getPlannedMortgageExtras(month): PlannedMortgageExtra[] {
    const next = shiftMonth(month, 1);
    const rows = this.#mortgageReport.getActiveMortgagePlans();
    return rows
      .map((r) => {
        const parts = [];
        if (r.extra_monthly > 0) parts.push({ amount: r.extra_monthly, what: 'extra each month' });
        if (r.extra_annual > 0 && r.annual_month === monthNumber(next))
          parts.push({ amount: r.extra_annual, what: 'yearly extra' });
        for (const o of JSON.parse(r.one_time || '[]')) {
          if (o.month === next) parts.push({ amount: o.amount, what: 'one-time payment' });
        }
        const amount = round2(
          Math.min(
            r.balance_current,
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
   *  1. Raise next month's budget for categories you keep overspending.
   *  2. Build the emergency fund (up to emergencyFundShare of the leftover).
   *  3. Make the extra mortgage payments your payoff plan calls for, then pay
   *     extra on debt at debtMinRate APR or more (up to debtShare of what's left),
   *     aimed at the debt your payoff plan (avalanche or snowball) works on first.
   *  4. Stay on pace for goals with a target date, soonest first.
   *  5. Split the rest between investing and savings.
   * Nothing moves money: these are suggestions you accept or edit.
   */
  suggestAllocations(month, { today }: { today?: string } = {}): AllocationPlan {
    const summary = this.#budgetService.getMonthSummary(month);
    const settings = this.#budgetSettingsService.getBudgetSettings();
    const suggestions = [];
    let remaining = Math.floor(summary.leftover);

    if (remaining <= 0) {
      const over = summary.categories
        .filter((c) => c.kind === 'expense' && c.remaining < 0)
        .sort((a, b) => a.remaining - b.remaining)
        .slice(0, 3);
      return {
        summary,
        settings,
        leftover: summary.leftover,
        suggestions,
        shortfall: {
          amount: round2(-summary.leftover),
          message: over.length
            ? `You spent more than you earned. The biggest overruns were ${over.map((c) => `${c.name} ($${-c.remaining})`).join(', ')}.`
            : 'You spent more than you earned this month.',
        },
      };
    }

    const take = (amount) => {
      const a = Math.max(0, Math.min(Math.floor(amount), remaining));
      remaining -= a;
      return a;
    };

    // 0. Sinking funds: what each needs set aside for the month after this one.
    for (const f of this.#getFundSuggestions(month, today)) {
      const amount = take(f.amount);
      if (amount > 0) suggestions.push({ ...f, amount });
    }

    // 1. Categories over budget in at least 2 of the last 3 months (this one included).
    const history = [0, -1, -2].map((d) => this.#budgetService.getMonthSummary(shiftMonth(month, d)));
    for (const cat of summary.categories.filter((c) => c.kind === 'expense' && c.budget > 0)) {
      const overages = history
        .map((h) => h.categories.find((c) => c.id === cat.id))
        .filter((c) => c && c.remaining < 0)
        .map((c) => -c.remaining);
      if (overages.length >= 2) {
        const avg = Math.ceil(overages.reduce((a, b) => a + b, 0) / overages.length);
        const amount = take(avg);
        if (amount > 0) {
          suggestions.push({
            type: 'raise_budget',
            target_id: cat.id,
            label: `${cat.name} budget`,
            amount,
            reason: `Over budget in ${overages.length} of the last 3 months, by about $${avg} on average.`,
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
            reason: `$${Math.round(ef.saved_amount)} of a $${target} target (${settings.emergencyFundMonths} months of spending).`,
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
          reason: `From your mortgage payoff plan (${p.parts.map((x) => `${money0(x.amount)} ${x.what}`).join(', ')}). Pay it as principal only.`,
        });
      }
    }

    // 3b. Debt with a meaningful interest rate (mortgages with a plan already got theirs).
    const debts = listDebts(this.#legacyData).filter(
      (d) => (d.interest_rate ?? 0) >= settings.debtMinRate && !planned.some((p) => p.account_id === d.account_id),
    );
    const focus = focusDebt(debts, settings.debtStrategy);
    if (focus && remaining > 0) {
      const amount = take(Math.min(Math.ceil(focus.balance), remaining * settings.debtShare));
      if (amount > 0) {
        const why =
          settings.debtStrategy === 'snowball'
            ? `Smallest balance (${money0(focus.balance)} owed), so it's gone soonest and its minimum frees up.`
            : `Highest interest rate (${focus.interest_rate}% APR, ${money0(focus.balance)} owed), so each dollar saves the most interest.`;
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
      const gap = g.target_amount - g.saved_amount;
      const perMonth = g.target_date ? Math.ceil(gap / monthsUntil(month, g.target_date)) : 0;
      if (!perMonth) continue;
      const amount = take(perMonth);
      if (amount > 0) {
        suggestions.push({
          type: 'goal',
          target_id: g.id,
          label: g.name,
          amount,
          reason: `$${Math.ceil(gap)} to go by ${g.target_date}, about $${perMonth} a month.`,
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
    return { summary, settings, leftover: summary.leftover, suggestions, applied };
  }

  // Each fund's set-aside for the month after `month` (the leftover of a
  // finished month goes toward what's coming next), less anything already put in.
  #getFundSuggestions(month, today = new Date().toISOString().slice(0, 10)) {
    const planMonth = shiftMonth(month, 1);
    const asOf = `${planMonth}-01` > today ? `${planMonth}-01` : today;
    const plan = flatFunds(this.#fundService.getFundPlan(asOf));
    return plan
      .filter((f) => f.still_this_month > 0)
      .map((f) => ({
        type: 'fund',
        target_id: f.id,
        label: `${f.emoji || '🪣'} ${f.label}`,
        amount: Math.ceil(f.still_this_month),
        reason:
          f.monthly_amount != null
            ? `Your set amount of ${money0(f.monthly_amount)} a month.`
            : f.past_due
              ? `It was due ${niceDate(f.next_due)} and still needs ${money0(f.need)}.`
              : `${money0(f.balance)} of ${money0(f.target_amount)} saved, due ${niceDate(f.next_due)}: about ${money0(f.monthly)} a month.`,
      }));
  }

  // Record what you decided. Goals get credited and raised budgets land on next month.
  applyAllocations(month, allocations) {
    monthBounds(month);
    const fundContributions = this.#fundContributionStore;
    const allocationStore = this.#allocationStore;
    const goals = this.#goalStore;
    const monthBudgets = this.#monthBudgetStore;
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
    const next = shiftMonth(month, 1);
    this.#transactionRunner.runInTransaction(() => {
      for (const a of allocations) {
        const amount = Number(a.amount);
        const allocationId = allocationStore.insertAllocation({
          month,
          type: a.type,
          target_id: a.target_id ?? null,
          label: a.label || a.type,
          amount,
        });
        if (a.type === 'fund') {
          // Lands on the 1st of the next month: it's that month's set-aside.
          fundContributions.insertFundContribution({
            fund_id: Number(a.target_id),
            date: `${next}-01`,
            amount,
            note: `From ${month} leftover`,
            allocation_id: allocationId,
          });
        } else if (a.type === 'goal') {
          goals.creditGoal(a.target_id, amount);
        } else if (a.type === 'raise_budget') {
          const cat = this.#readonlyCategoryStore.getCategoryById(a.target_id);
          const existing = monthBudgets.getMonthBudgetAmount(next, a.target_id);
          const base = existing !== undefined ? existing : cat.monthly_budget;
          monthBudgets.upsertMonthBudget(next, a.target_id, base + amount);
        }
      }
    });
    return allocationStore.getAllocationsForMonthInAppliedOrder(month);
  }

  // Undo a month's applied leftover (e.g. you changed your mind).
  undoAllocations(month): void {
    const next = shiftMonth(month, 1);
    const fundContributions = this.#fundContributionStore;
    const allocations = this.#allocationStore;
    const goals = this.#goalStore;
    const monthBudgets = this.#monthBudgetStore;
    this.#transactionRunner.runInTransaction(() => {
      for (const a of allocations.getAllocationsForMonthInAppliedOrder(month)) {
        if (a.type === 'goal') {
          goals.debitGoal(a.target_id, a.amount);
        } else if (a.type === 'raise_budget') {
          monthBudgets.lowerMonthBudget(next, a.target_id as number, a.amount);
        }
      }
      fundContributions.deleteMonthEndFundContributions(month);
      allocations.deleteAllocationsForMonth(month);
    });
  }
}

/**
 * Temporary, until follow-up PR 13: the monthly report still takes the `data` bag, so it
 * builds the month-end service from it for the call. The services the server runs are built
 * once in wiring.ts.
 */
export function buildLegacyAllocationService(data: Data): AllocationService {
  return new AllocationService({
    allocationStore: data.allocations,
    fundContributionStore: data.fundContributions,
    goalStore: data.goals,
    readonlyCategoryStore: data.categories,
    monthBudgetStore: data.monthBudgets,
    readonlyFundStore: data.funds,
    mortgageReport: data.reports.mortgage,
    budgetService: buildLegacyBudgetService(data),
    budgetSettingsService: buildLegacyBudgetSettingsService(data),
    fundService: buildLegacyFundService(data),
    transactionRunner: { runInTransaction: (fn) => data.transaction(fn) },
    legacyData: data,
  });
}
