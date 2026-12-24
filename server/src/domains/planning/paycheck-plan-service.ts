// The plan by paycheck: which bills each paycheck covers before the next one, what it has to keep
// for a later one that can't cover its own, and what is left to use. It only calculates.
//
// It runs day by day on the same bills, card payments, pay and everyday spending as the bill
// calendar. A paycheck covers up to and including the next payday, because a bill due that day can
// leave before the pay lands. In order, checking has to cover: every bill and all everyday spending
// ahead with the low-balance amount left over, then money already set aside, then this month's
// sinking-fund amounts. The rest is left to use.
import { addDays, daysBetween, daysInMonth, monthOf, monthsBetween } from '../../utils/dates.ts';
import { round2 } from '../../utils/money.ts';
import { flatFunds } from '../funds/fund-service.ts';
import { findLowBalance } from './calendar-service.ts';
import { getDailyBalances } from './forecast-service.ts';
import { getPaychecks, occurrencesBetween } from './recurring-service.ts';
import type { IReadonlyAccountStore } from '../../db/interfaces/account-store.ts';
import type { IReadonlyForecastReport } from '../../db/interfaces/forecast-report.ts';
import type { IReadonlyFundReport } from '../../db/interfaces/fund-report.ts';
import type { IReadonlyBudgetService } from '../budget/interfaces/budget-service.ts';
import type { IReadonlyBudgetSettingsService } from '../budget/interfaces/budget-settings-service.ts';
import type { IReadonlyFundService } from '../funds/interfaces/fund-service.ts';
import type { IReadonlyForecastService } from './interfaces/forecast-service.ts';
import type { IReadonlyRecurringService } from './interfaces/recurring-service.ts';
import type { IReadonlyPaycheckPlanService } from './interfaces/paycheck-plan-service.ts';
import type { CashFlow, DailyBalance, ForecastEvent } from './types/forecast.ts';
import type { Recurring, RecurringItem } from './types/recurring.ts';
import type { FundNeed } from '../funds/types/fund.ts';
import type { PaycheckPeriod, PaycheckPlan } from '../../../../shared/types/paycheck-plan.ts';

// How many paychecks are shown after today's stretch.
const PAYCHECKS_SHOWN = 2;
// How far ahead bills count, at least: a monthly bill comes up twice.
const MIN_DAYS_AHEAD = 62;
// Paydays are looked for this far ahead: enough for monthly pay.
const PAYDAY_SEARCH_DAYS = 160;
// Without a known payday, the plan is the next two weeks, as the cash forecast is.
const DAYS_WITHOUT_PAYDAY = 14;
// A paycheck this many days late is probably only late: a shortage is worked out as if it had come.
const MAX_DAYS_LATE = 3;

const sum = (xs: number[]): number => xs.reduce((s, x) => s + x, 0);

export class PaycheckPlanService implements IReadonlyPaycheckPlanService {
  #readonlyAccountStore: IReadonlyAccountStore;
  #fundReport: IReadonlyFundReport;
  #forecastReport: IReadonlyForecastReport;
  #recurringService: IReadonlyRecurringService;
  #forecastService: IReadonlyForecastService;
  #budgetService: IReadonlyBudgetService;
  #budgetSettingsService: IReadonlyBudgetSettingsService;
  #fundService: IReadonlyFundService;

  constructor({
    readonlyAccountStore,
    fundReport,
    forecastReport,
    recurringService,
    forecastService,
    budgetService,
    budgetSettingsService,
    fundService,
  }: {
    readonlyAccountStore: IReadonlyAccountStore;
    fundReport: IReadonlyFundReport;
    forecastReport: IReadonlyForecastReport;
    recurringService: IReadonlyRecurringService;
    forecastService: IReadonlyForecastService;
    budgetService: IReadonlyBudgetService;
    budgetSettingsService: IReadonlyBudgetSettingsService;
    fundService: IReadonlyFundService;
  }) {
    this.#readonlyAccountStore = readonlyAccountStore;
    this.#fundReport = fundReport;
    this.#forecastReport = forecastReport;
    this.#recurringService = recurringService;
    this.#forecastService = forecastService;
    this.#budgetService = budgetService;
    this.#budgetSettingsService = budgetSettingsService;
    this.#fundService = fundService;
  }

  getPaycheckPlan(today: string, options: { recurring?: Recurring } = {}): PaycheckPlan {
    const recurring = options.recurring ?? this.#recurringService.getRecurring(today);
    const settings = this.#budgetSettingsService.getBudgetSettings();
    const cushion = Math.max(0, settings.lowBalanceAmount);
    const { accounts } = this.#forecastService.getCashAccounts();
    const paychecks = this.#getCheckingPaychecks(recurring);

    // Shown: today's stretch and the next paychecks. Worked out: at least one more pay cycle, or the
    // last one shown would never keep anything for what comes after it.
    const paydays = [
      ...new Set(
        paychecks.flatMap((p) => occurrencesBetween(p, addDays(today, 1), addDays(today, PAYDAY_SEARCH_DAYS))),
      ),
    ].sort();
    const hasPaydays = paydays.length > PAYCHECKS_SHOWN + 1;
    const ends = hasPaydays
      ? paydays.filter((d, i) => i <= PAYCHECKS_SHOWN + 1 || paydays[i - 1] < addDays(today, MIN_DAYS_AHEAD))
      : [addDays(today, DAYS_WITHOUT_PAYDAY)];
    const to = ends[ends.length - 1];

    const fundPlan = flatFunds(this.#fundService.getFundPlan(today));
    const { cash, flow, needs } = this.#getFlows(
      today,
      to,
      recurring,
      fundPlan,
      this.#fundService.getFundNeeds(today, monthsBetween(monthOf(today), monthOf(to)) + 1),
    );
    const days = getDailyBalances(flow, today, to);

    const fundBalance = sum(fundPlan.map((f) => Math.max(0, f.balance)));
    const isInSavings = settings.fundMoneyPlace === 'savings';
    const inFunds = isInSavings ? 0 : fundBalance + this.#getFundMoneyOnCards();
    const rollover = this.#getUnspentRollover(today, recurring.bills);
    const reserve = inFunds + rollover;

    const awaited = this.#getAwaited(paychecks, today);
    // From checking, a bill a fund pays goes out in full, whether or not checking really has the fund's money.
    const spent = isInSavings ? flow : cash;
    const spentDays = getDailyBalances(spent, today, to);
    const getShortage = (end: string) =>
      accounts.length
        ? this.#getShortage(
            spentDays.filter((d) => d.date <= end),
            spent.events,
            cushion,
            awaited,
            today,
          )
        : null;
    const periods = this.#getPeriods({ today, ends, days, flow, cushion, reserve, needs });
    return {
      today,
      accounts: accounts.map((a) => a.name),
      has_paydays: hasPaydays,
      periods: accounts.length ? periods.slice(0, hasPaydays ? PAYCHECKS_SHOWN + 1 : 1) : [],
      daily_spend: round2(flow.daily_spend),
      shortage: getShortage(to),
      shortage_before_payday: getShortage(ends[0]),
      awaited,
      set_aside: {
        funds: round2(inFunds),
        rollover: round2(rollover),
        missing: accounts.length ? round2(reserve - periods[0].set_aside) : 0,
      },
      fund_money: {
        place: settings.fundMoneyPlace as PaycheckPlan['fund_money']['place'],
        balance: round2(fundBalance),
      },
      cards: {
        owed: round2(
          sum(
            this.#readonlyAccountStore
              .getSharedAccountsOfType('credit')
              .map((a) => Math.max(0, a.balance_current ?? 0)),
          ),
        ),
        usual_payment: round2(sum(recurring.card_payments.map((c) => c.amount))),
      },
    };
  }

  getPaychecksSince(since: string, recurring: Recurring): { name: string; date: string }[] {
    return this.#getCheckingPaychecks(recurring)
      .filter((p) => p.last_date >= since)
      .map((p) => ({ name: p.name, date: p.last_date }));
  }

  // Pay that goes into savings isn't there to plan with.
  #getCheckingPaychecks({ income }: Recurring): RecurringItem[] {
    const cashIds = new Set(this.#forecastService.getCashAccounts().accounts.map((a) => a.account_id));
    return getPaychecks(income.filter((i) => cashIds.has(i.account_id)));
  }

  // The calendar's bills and pay, less today's pay (it isn't in yet), as `cash`. In `flow` a bill a
  // sinking fund pays counts only for what the fund doesn't hold now. What it is still due to get may
  // not come in time, so the bill counts instead, and those amounts come off `needs`.
  #getFlows(
    today: string,
    to: string,
    recurring: Recurring,
    funds: { id: number; balance: number }[],
    allNeeds: FundNeed[],
  ): { cash: CashFlow; flow: CashFlow; needs: FundNeed[] } {
    const found = this.#forecastService.getCashFlow(today, to, recurring);
    const cash = { ...found, events: found.events.filter((e) => e.type !== 'income' || e.date !== today) };
    const needs = allNeeds.map((n) => ({ ...n }));
    const held = new Map(funds.map((f) => [f.id, Math.max(0, f.balance)]));
    const events: ForecastEvent[] = [];
    for (const e of cash.events) {
      const has = e.fund_id === undefined ? undefined : held.get(e.fund_id);
      if (e.fund_id === undefined || has === undefined) {
        events.push(e);
        continue;
      }
      const paid = Math.min(-e.amount, has);
      held.set(e.fund_id, has - paid);
      let rest = -e.amount - paid;
      if (rest >= 0.01) events.push({ ...e, amount: -rest });
      for (const need of needs) {
        if (need.fund_id !== e.fund_id || need.month > monthOf(e.date)) continue;
        const covered = Math.min(need.amount, rest);
        need.amount -= covered;
        rest -= covered;
      }
    }
    return { cash, flow: { ...cash, events }, needs };
  }

  // A fund's balance drops when you spend from it on a card, but the money is in checking until the
  // card is paid: what funds paid for on each card since its last payment, at most what is owed on it.
  // The balance doesn't have pending charges in it yet.
  #getFundMoneyOnCards(): number {
    return sum(
      this.#readonlyAccountStore.getSharedAccountsOfType('credit').map((a) => {
        const owed = (a.balance_current ?? 0) + this.#forecastReport.getPendingChargesTotal(a.account_id);
        return Math.max(0, Math.min(owed, this.#fundReport.getFundSpendingSinceCardPayment(a.account_id)));
      }),
    );
  }

  // What rollover categories are expected to have unspent at the end of the month, which stays theirs:
  // what they have left now, less the bigger of their bills still due and the rest of the month's
  // share of the budget.
  #getUnspentRollover(today: string, bills: RecurringItem[]): number {
    const month = monthOf(today);
    const daysLeft = daysInMonth(month) - Number(today.slice(8));
    const end = addDays(today, daysLeft);
    return sum(
      this.#budgetService
        .getMonthSummary(month)
        .categories.filter((c) => c.carried !== undefined)
        .map((c) => {
          const due = sum(
            bills
              // What a fund pays doesn't use the budget.
              .filter((b) => b.category === c.name && b.fund_id === null)
              .map((b) => (occurrencesBetween(b, today, end).length + (b.overdue ? 1 : 0)) * b.amount),
          );
          return Math.max(0, c.remaining - Math.max(due, (c.budget * daysLeft) / daysInMonth(month)));
        }),
    );
  }

  #getPeriods({
    today,
    ends,
    days,
    flow,
    cushion,
    reserve,
    needs,
  }: {
    today: string;
    ends: string[];
    days: DailyBalance[];
    flow: CashFlow;
    cushion: number;
    reserve: number;
    needs: FundNeed[];
  }): PaycheckPeriod[] {
    const starts = [today, ...ends.slice(0, -1)];
    // The day that leaves the least to spend, from each period on. It is what limits that period.
    const tightest: DailyBalance[] = [];
    let worst: DailyBalance = days[days.length - 1];
    let i = days.length - 1;
    for (let p = starts.length - 1; p >= 0; p--) {
      // A payday's low point is before the pay lands, so it belongs to the period before.
      for (; i >= 0 && (p === 0 || days[i].date > starts[p]); i--) if (days[i].low <= worst.low) worst = days[i];
      tightest[p] = worst;
    }

    const periods: PaycheckPeriod[] = [];
    let spendable = 0; // what the periods so far can use in all, above the cushion
    let kept = 0;
    let owedToFunds = 0;
    let month = '';
    starts.forEach((from, p) => {
      const to = ends[p];
      const isFirst = p === 0;
      const within = (e: ForecastEvent) => (isFirst || e.date > from) && e.date <= to;
      const outgoing = flow.events.filter((e) => e.type !== 'income' && within(e));
      // This payday's pay, and anything small that comes in before the next.
      const income = flow.events.filter((e) => e.type === 'income' && e.date >= from && e.date < to);
      const bills = sum(outgoing.map((e) => -e.amount));
      const everyday = flow.daily_spend * daysBetween(from, to);
      const balance = isFirst ? flow.balance : 0;

      const now = Math.max(spendable, tightest[p].low - cushion, 0);
      const setAside = Math.min(reserve, now) - Math.min(reserve, spendable);
      const free = now - spendable - setAside;
      spendable = now;
      // Each month's fund amounts, from its first paycheck with room.
      if (monthOf(from) !== month) {
        const before = month;
        month = monthOf(from);
        // A month without a payday comes along with the next one.
        owedToFunds += sum(needs.filter((n) => n.month > before && n.month <= month).map((n) => n.amount));
      }
      const funds = Math.min(free, owedToFunds);
      owedToFunds -= funds;

      const rest =
        balance +
        sum(income.map((e) => e.amount)) +
        kept -
        bills -
        everyday -
        (isFirst ? cushion : 0) -
        setAside -
        free;
      const limit = tightest[p];
      periods.push({
        from,
        to,
        balance: round2(balance),
        income: income.map((e) => ({ name: e.name, amount: round2(e.amount), date: e.date })),
        kept_before: round2(kept),
        bills: outgoing.map((e) => ({
          name: e.name,
          amount: round2(-e.amount),
          date: e.date,
          type: e.type === 'card' ? 'card' : 'bill',
          late: Boolean(e.late),
        })),
        bills_total: round2(bills),
        everyday: round2(everyday),
        cushion: isFirst ? round2(cushion) : 0,
        set_aside: round2(setAside),
        funds: round2(funds),
        keep: round2(Math.max(0, rest)),
        keep_for: rest >= 0.01 ? this.#getReason(flow.events, to, limit.date) : null,
        short: round2(Math.max(0, -rest)),
        left: round2(free - funds),
      });
      kept = rest;
    });
    return periods;
  }

  // The biggest bill between the next payday and the tightest day: what the money is kept for.
  #getReason(events: ForecastEvent[], after: string, to: string): PaycheckPeriod['keep_for'] {
    const biggest = events
      .filter((e) => e.type !== 'income' && e.date > after && e.date <= to)
      .sort((a, b) => a.amount - b.amount)[0];
    return biggest ? { name: biggest.name, date: biggest.date } : null;
  }

  // The first time checking runs under the cushion, as the low-balance alert has it.
  #getShortage(
    days: DailyBalance[],
    events: ForecastEvent[],
    cushion: number,
    awaited: PaycheckPlan['awaited'],
    today: string,
  ): PaycheckPlan['shortage'] {
    const coming = sum(awaited.filter((p) => daysBetween(p.date, today) <= MAX_DAYS_LATE).map((p) => p.amount));
    const low = findLowBalance(
      {
        events,
        days: days.map((d) => ({ date: d.date, low: round2(d.low + coming), balance: round2(d.balance + coming) })),
      },
      cushion,
    );
    if (!low) return null;
    const biggest = [...low.bills].sort((a, b) => b.amount - a.amount)[0];
    return {
      amount: round2(cushion - low.balance),
      date: low.date,
      bill: biggest ? { name: biggest.name, amount: round2(biggest.amount), date: biggest.date } : null,
    };
  }

  #getAwaited(paychecks: RecurringItem[], today: string): PaycheckPlan['awaited'] {
    return paychecks
      .filter((p) => p.next_date <= today)
      .map((p) => ({ name: p.name, amount: p.amount, date: p.next_date }));
  }
}
