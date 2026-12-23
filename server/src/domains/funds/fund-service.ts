// Sinking funds: money set aside a little each month for a cost you know is
// coming (car registration, insurance, Christmas). Each fund has a target and
// a due date, so the app works out how much to put away each month. Spending
// you assign to a fund (by hand, by an auto-rule, or per split part) draws its
// balance down, and that spending doesn't count against the month's budget:
// the fund already paid for it.
//
// A fund can hold groups (Car > Registration, Maintenance). Each group has its
// own target, due date and balance; the fund shows them added up. Groups are
// one level deep.
import { addMonths, isDate, monthOf, monthsBetween, shiftMonth } from '../../utils/dates.ts';
import { badRequest, notFound } from '../../utils/http-errors.ts';
import { round2 } from '../../utils/money.ts';
import { hasOwnKey, toNumberOrNull } from '../../utils/values.ts';
import type { FundFields, FundRow } from '../../db/types/fund.ts';
import type { TransactionFund } from '../../db/types/transaction.ts';
import type { IFundStore } from '../../db/interfaces/fund-store.ts';
import type { IFundContributionStore } from '../../db/interfaces/fund-contribution-store.ts';
import type { IReadonlyFundReport } from '../../db/interfaces/fund-report.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { IRuleStore } from '../../db/interfaces/rule-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { IRuleService } from '../transactions/interfaces/rule-service.ts';
import type { IFundService } from './interfaces/fund-service.ts';
import type { Fund, FundPlan } from '../../../../shared/types/funds.ts';
import type { FlatFund, FundLabel, FundActivityItem, FundNeed } from './types/fund.ts';

export const REPEAT_CHOICES = [0, 1, 3, 6, 12, 24];

/** The due date on or after `asOf`, for a fund that repeats. One-time funds keep theirs. */
export function nextDueDate(fund: Pick<FundRow, 'due_date' | 'repeat_months'>, asOf: string): string | null {
  if (!fund.due_date) return null;
  if (!fund.repeat_months || fund.due_date >= asOf) return fund.due_date;
  // Step from the first due date so the day of month never drifts (Jan 31 > Feb 28 > Mar 31).
  for (let k = 1; k < 1200; k++) {
    const d = addMonths(fund.due_date, k * fund.repeat_months);
    if (d >= asOf) return d;
  }
  return fund.due_date;
}

/**
 * What to set aside in `month` for a fund that holds `balance` when the month starts: the fixed amount
 * you chose until the target is reached, or what's missing spread over the months before the due one.
 */
function getMonthlyAmount(
  fund: Pick<FundRow, 'monthly_amount' | 'target_amount'>,
  { month, balance, nextDue, pastDue }: { month: string; balance: number; nextDue: string | null; pastDue: boolean },
): { monthly: number; monthsLeft: number | null } {
  const target = fund.target_amount ?? 0;
  if (fund.monthly_amount != null)
    return { monthly: target > 0 && balance >= target ? 0 : fund.monthly_amount, monthsLeft: null };
  if (!(target > 0 && nextDue)) return { monthly: 0, monthsLeft: null };
  if (pastDue) return { monthly: Math.max(0, Math.ceil(target - balance)), monthsLeft: null };
  // Save in the months before the due month (at least one).
  const monthsLeft = Math.max(1, monthsBetween(month, monthOf(nextDue)));
  return { monthly: Math.max(0, Math.ceil((target - balance) / monthsLeft)), monthsLeft };
}

/** Every fund and group as one flat list, each with its full label, for pickers and month end. */
export function flatFunds(plan: FundPlan): FlatFund[] {
  const out: FlatFund[] = [];
  for (const f of plan.funds) {
    out.push({ ...f, label: f.name });
    // getFundPlan gives every fund its groups.
    for (const g of f.groups ?? []) out.push({ ...g, label: `${f.name} › ${g.name}`, emoji: f.emoji });
  }
  return out;
}

export class FundService implements IFundService {
  #fundStore: IFundStore;
  #fundContributionStore: IFundContributionStore;
  #fundReport: IReadonlyFundReport;
  #transactionStore: ITransactionStore;
  #ruleStore: IRuleStore;
  #ruleService: IRuleService;
  #transactionRunner: ITransactionRunner;

  constructor({
    fundStore,
    fundContributionStore,
    fundReport,
    transactionStore,
    ruleStore,
    ruleService,
    transactionRunner,
  }: {
    fundStore: IFundStore;
    fundContributionStore: IFundContributionStore;
    fundReport: IReadonlyFundReport;
    transactionStore: ITransactionStore;
    ruleStore: IRuleStore;
    ruleService: IRuleService;
    transactionRunner: ITransactionRunner;
  }) {
    this.#fundStore = fundStore;
    this.#fundContributionStore = fundContributionStore;
    this.#fundReport = fundReport;
    this.#transactionStore = transactionStore;
    this.#ruleStore = ruleStore;
    this.#ruleService = ruleService;
    this.#transactionRunner = transactionRunner;
  }

  /** "Car › Registration" for every fund and group, by id. */
  getFundLabels(): Map<number, FundLabel> {
    const rows = this.#fundStore.getFundsInDisplayOrder();
    const byId = new Map(rows.map((f) => [f.id, f]));
    const out = new Map<number, FundLabel>();
    for (const f of rows) {
      const parent = f.parent_id ? byId.get(f.parent_id) : null;
      out.set(f.id, {
        label: parent ? `${parent.name} › ${f.name}` : f.name,
        emoji: (parent ?? f).emoji || '🪣',
      });
    }
    return out;
  }

  /** Throws unless `id` is a fund (or group). Returns the id as a number, or null for none. */
  checkFundId(id: unknown): number | null {
    if (id === null || id === undefined || id === '') return null;
    const n = Number(id);
    if (!this.#fundStore.hasFund(n)) throw badRequest('Unknown fund');
    return n;
  }

  #cleanFund(body: Record<string, unknown> | null | undefined, existing: Partial<FundRow> = {}): FundFields {
    const has = (k: string): boolean => hasOwnKey(body, k);
    // Read only what has() found, so no body reads nothing.
    const values = body ?? {};
    const pick = (k: keyof FundFields): unknown => (has(k) ? values[k] : existing[k]);
    const funds = this.#fundStore;
    const money = (v: unknown, what: string): number | null => {
      const n = toNumberOrNull(v);
      if (n === null) return null;
      if (!Number.isFinite(n) || n < 0) throw badRequest(`${what} must be 0 or more`);
      return round2(n);
    };
    const name = String(pick('name') ?? '')
      .trim()
      .slice(0, 60);
    if (!name) throw badRequest('Give the fund a name');
    const pickedDue = pick('due_date') || null;
    if (pickedDue !== null && !isDate(pickedDue)) throw badRequest('Due date must look like YYYY-MM-DD');
    // Past the check, it is a date or null.
    const due = isDate(pickedDue) ? pickedDue : null;
    const repeat = Number(pick('repeat_months') ?? 0);
    if (!REPEAT_CHOICES.includes(repeat)) throw badRequest('Repeat must be once, monthly, every 3, 6, 12 or 24 months');
    const pickedParent = pick('parent_id') ?? null;
    let parentId: number | null = null;
    if (pickedParent !== null && pickedParent !== '') {
      parentId = Number(pickedParent);
      const parent = funds.getFundById(parentId);
      if (!parent) throw badRequest('Unknown fund');
      if (parent.parent_id) throw badRequest('Groups can’t have groups of their own');
      if (existing.id && parentId === existing.id) throw badRequest('A fund can’t be its own group');
      if (existing.id && funds.getFundGroupIds(existing.id).length > 0) {
        throw badRequest('This fund has groups, so it can’t become a group itself');
      }
    }
    const emoji = pick('emoji') ? String(pick('emoji')).trim().slice(0, 8) : null;
    return {
      name,
      emoji,
      parent_id: parentId,
      target_amount: money(pick('target_amount'), 'Target'),
      due_date: due,
      repeat_months: repeat,
      monthly_amount: money(pick('monthly_amount'), 'Monthly amount'),
      starting_balance: money(pick('starting_balance'), 'Starting balance') ?? 0,
    };
  }

  createFund(body: Record<string, unknown> | undefined): number {
    const f = this.#cleanFund(body);
    return this.#fundStore.insertFund(f);
  }

  updateFund(id: unknown, body: Record<string, unknown> | undefined): number {
    const existing = this.#fundStore.getFundById(Number(id));
    if (!existing) throw notFound();
    const f = this.#cleanFund(body, existing);
    this.#fundStore.updateFund(existing.id, f);
    return existing.id;
  }

  /** Delete a fund and its groups. Transactions that drew from them go back to no fund (rules may pick them up again). */
  deleteFund(id: unknown): number[] {
    const fund = this.#fundStore.getFundById(Number(id));
    if (!fund) throw notFound();
    const ids = [fund.id, ...this.#fundStore.getFundGroupIds(fund.id)];
    this.#transactionRunner.runInTransaction(() => {
      this.#transactionStore.clearFundSourcesForFunds(ids);
      // A fund-only rule has nothing left to do without its fund.
      this.#ruleStore.deleteFundOnlyRulesForFunds(ids);
      // fund_id on transactions, splits and other rules is cleared by the foreign key.
      this.#fundStore.deleteFunds(ids);
      this.#ruleService.assignFundsByRules();
    });
    return ids;
  }

  /** Put money in (positive) or take it out (negative) by hand. */
  addFundContribution(
    fundId: unknown,
    { amount, note, date }: { amount?: unknown; note?: unknown; date?: string },
    today: string,
  ): number {
    this.checkFundId(fundId);
    const n = round2(Number(amount));
    if (!Number.isFinite(n) || n === 0) throw badRequest('Enter an amount');
    if (date && !isDate(date)) throw badRequest('Date must look like YYYY-MM-DD');
    return this.#fundContributionStore.insertFundContribution({
      fund_id: Number(fundId),
      date: date || today,
      amount: n,
      note: note ? String(note).trim().slice(0, 120) || null : null,
      allocation_id: null,
    });
  }

  deleteFundContribution(id: unknown): void {
    const c = this.#fundContributionStore.getFundContributionById(Number(id));
    if (!c) throw notFound();
    if (c.allocation_id) throw badRequest('This came from a month-end plan. Undo that month in Month end instead.');
    this.#fundContributionStore.deleteFundContribution(c.id);
  }

  // ---- Assigning spending to funds ---------------------------------------------

  /**
   * Choose a transaction's fund by hand. fundId null = "not from a fund" (rules
   * leave it alone); 'auto' = let the rules decide again.
   */
  setTransactionFund(transactionId: string, fundId: unknown): TransactionFund | undefined {
    const transactions = this.#transactionStore;
    if (!transactions.hasTransaction(transactionId)) throw notFound();
    if (fundId === 'auto') {
      // No fund and no source: the rules choose again.
      transactions.setTransactionFund(transactionId, null, null);
      this.#ruleService.assignFundsByRules();
    } else {
      transactions.setTransactionFund(transactionId, this.checkFundId(fundId), 'user');
    }
    return transactions.getTransactionFund(transactionId);
  }

  /** A pending charge posts under a new id: keep the fund you picked for it. */
  carryFundsToPosted(added: { transaction_id: string; pending_transaction_id?: string | null }[] = []): void {
    for (const t of added) {
      if (!t.pending_transaction_id || t.pending_transaction_id === t.transaction_id) continue;
      const old = this.#transactionStore.getTransactionFund(t.pending_transaction_id);
      if (old?.fund_source === 'user')
        this.#transactionStore.setTransactionFundUnlessPickedByHand(t.transaction_id, old.fund_id, old.fund_source);
    }
  }

  // ---- Balances and the monthly set-aside ----------------------------------------

  /**
   * Every fund with its balance and what to set aside this month, groups nested
   * under their fund. `today` is 'YYYY-MM-DD'; the plan is for today's month.
   *
   * balance = starting balance + money put in − spending assigned to it.
   * monthly = the fixed amount you chose, or what's still needed (target minus
   *   the balance at the start of the month) spread over the months left before
   *   it's due, so it's ready by the month before. A repeating fund rolls to its
   *   next due date once one passes.
   */
  getFundPlan(today: string): FundPlan {
    const month = monthOf(today);
    const monthStart = `${month}-01`;
    const rows = this.#fundStore.getFundsInDisplayOrder();
    const put = new Map(this.#fundContributionStore.getFundContributionTotals(monthStart).map((r) => [r.fund_id, r]));
    const spent = new Map(this.#fundReport.getFundSpentTotals(monthStart).map((r) => [r.fund_id, r]));

    const plan = (f: FundRow): Fund => {
      const contributed = put.get(f.id)?.total ?? 0;
      const contributedThisMonth = put.get(f.id)?.this_month ?? 0;
      const spentTotal = spent.get(f.id)?.total ?? 0;
      const balance = round2(f.starting_balance + contributed - spentTotal);
      const startOfMonth = balance - contributedThisMonth;
      const nextDue = nextDueDate(f, today);
      const pastDue = Boolean(nextDue && nextDue < today); // one-time and the date has gone by
      const target = f.target_amount ?? 0;
      const need = Math.max(0, round2(target - balance));
      const { monthly, monthsLeft } = getMonthlyAmount(f, { month, balance: startOfMonth, nextDue, pastDue });
      const stillThisMonth = Math.max(0, round2(monthly - contributedThisMonth));
      return {
        id: f.id,
        parent_id: f.parent_id,
        name: f.name,
        emoji: f.emoji,
        target_amount: f.target_amount,
        due_date: f.due_date,
        repeat_months: f.repeat_months,
        monthly_amount: f.monthly_amount,
        starting_balance: f.starting_balance,
        next_due: nextDue,
        past_due: pastDue,
        months_left: monthsLeft,
        balance,
        contributed: round2(contributed),
        spent: round2(spentTotal),
        spent_this_month: round2(spent.get(f.id)?.this_month ?? 0),
        transactions: spent.get(f.id)?.n ?? 0,
        need,
        funded: target > 0 && balance >= target,
        short: balance < 0 ? round2(-balance) : 0,
        monthly: round2(monthly),
        contributed_this_month: round2(contributedThisMonth),
        still_this_month: stillThisMonth,
      };
    };

    const all = rows.map(plan);
    const top = all.filter((f) => !f.parent_id);
    for (const f of top) {
      const groups = all.filter((g) => g.parent_id === f.id);
      f.groups = groups;
      const sum = (k: 'balance' | 'monthly' | 'still_this_month' | 'spent_this_month') =>
        round2(f[k] + groups.reduce((s, g) => s + (g[k] ?? 0), 0));
      const dues = [f, ...groups]
        .filter((x) => x.next_due && !x.past_due)
        .map((x) => x.next_due)
        .sort();
      f.total = {
        balance: sum('balance'),
        target: round2((f.target_amount ?? 0) + groups.reduce((s, g) => s + (g.target_amount ?? 0), 0)),
        monthly: sum('monthly'),
        still_this_month: sum('still_this_month'),
        spent_this_month: sum('spent_this_month'),
        next_due: dues[0] ?? null,
      };
    }
    return {
      month,
      funds: top,
      totals: {
        // Every top-level fund got its total in the loop above.
        balance: round2(top.reduce((s, f) => s + (f.total?.balance ?? 0), 0)),
        monthly: round2(all.reduce((s, f) => s + f.monthly, 0)),
        still_this_month: round2(all.reduce((s, f) => s + f.still_this_month, 0)),
        spent_this_month: round2(all.reduce((s, f) => s + f.spent_this_month, 0)),
      },
    };
  }

  getFundNeeds(today: string, months: number): FundNeed[] {
    const thisMonth = monthOf(today);
    const needs: FundNeed[] = [];
    for (const f of flatFunds(this.getFundPlan(today))) {
      // A one-time cost that was paid needs nothing more.
      if (f.past_due && !f.repeat_months && f.spent >= (f.target_amount ?? 0)) continue;
      let balance = f.balance;
      let from = today;
      for (let k = 0; k < months; k++) {
        const month = shiftMonth(thisMonth, k);
        let amount = f.still_this_month;
        if (k > 0) {
          const start = `${month}-01`;
          // A due date since the last look took its target out. A one-time fund is done after it.
          const due = nextDueDate(f, from);
          const isPast = due !== null && due < start;
          if (isPast && !f.repeat_months) break;
          if (isPast) balance = Math.max(0, balance - (f.target_amount ?? 0));
          amount = getMonthlyAmount(f, { month, balance, nextDue: nextDueDate(f, start), pastDue: false }).monthly;
          from = start;
        }
        if (amount > 0) needs.push({ fund_id: f.id, month, amount });
        balance += amount;
      }
    }
    return needs;
  }

  /** What went in and out of a fund (and its groups), newest first. */
  getFundActivity(id: unknown, limit = 100): FundActivityItem[] {
    const fund = this.#fundStore.getFundById(Number(id));
    if (!fund) throw notFound();
    const fundIds = [fund.id, ...this.#fundStore.getFundGroupIds(fund.id)];
    const labels = this.getFundLabels();
    const contributions = this.#fundContributionStore.getFundContributionsNewestFirst(fundIds, limit).map((c) => ({
      kind: c.allocation_id ? 'month_end' : 'manual',
      id: c.id,
      fund_id: c.fund_id,
      fund: labels.get(c.fund_id)?.label,
      date: c.date,
      amount: c.amount,
      note: c.note,
    }));
    const spending = this.#fundReport.getFundSpendingNewestFirst(fundIds, limit).map((t) => ({
      kind: 'spending',
      transaction_id: t.transaction_id,
      split: t.split_id != null,
      fund_id: t.fund_id,
      fund: labels.get(t.fund_id)?.label,
      date: t.date,
      amount: -t.amount,
      name: t.name,
      note: t.split_note,
      category: t.category,
      pending: Boolean(t.pending),
    }));
    return [...contributions, ...spending].sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
  }

  /** Fund due dates between two days, for the bill calendar. */
  getFundDueDates(from: string, to: string, today: string): { date: string; fund: FlatFund }[] {
    const plan = flatFunds(this.getFundPlan(today));
    const out: { date: string; fund: FlatFund }[] = [];
    for (const f of plan) {
      // No target (null) is not above 0, as before.
      if (!f.due_date || !((f.target_amount ?? 0) > 0)) continue;
      // Every due date in range (repeating funds can land more than once).
      let d = f.due_date;
      for (let k = 1; d <= to && k < 1200; k++) {
        if (d >= from) out.push({ date: d, fund: f });
        if (!f.repeat_months) break;
        d = addMonths(f.due_date, k * f.repeat_months);
      }
    }
    return out;
  }
}
