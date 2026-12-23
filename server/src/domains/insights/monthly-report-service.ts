// The monthly report: one look back at a finished month. Spending against the
// budget, income, how net worth and investments moved, what changed from the
// month before, and where the leftover could go (from month end).
import { wholeTransactions } from '../transactions/split-service.ts';
import { shiftMonth, monthBounds, monthName } from '../../utils/dates.ts';
import { round2, formatMoneyAbs, formatMoneyWholeAbs } from '../../utils/money.ts';
import { INVESTMENT_ACCOUNT_TYPES } from '../../config/constants.ts';
import type { IReadonlyNetWorthSnapshotStore } from '../../db/interfaces/net-worth-snapshot-store.ts';
import type { IReadonlyInvestmentActivityStore } from '../../db/interfaces/investment-activity-store.ts';
import type { IReadonlyAccountStore } from '../../db/interfaces/account-store.ts';
import type { IReadonlyTransactionReport } from '../../db/interfaces/transaction-report.ts';
import type { IAlertStore } from '../../db/interfaces/alert-store.ts';
import type { NewAlert } from '../../db/types/alert.ts';
import type { NetWorthSnapshotRow } from '../../db/types/net-worth-snapshot.ts';
import type { IReadonlyBudgetService } from '../budget/interfaces/budget-service.ts';
import type { IReadonlyAllocationService } from '../budget/interfaces/allocation-service.ts';
import type { IReadonlyBudgetSettingsService } from '../budget/interfaces/budget-settings-service.ts';
import type { IReadonlyTrendService } from './interfaces/trend-service.ts';
import type { IReadonlyRecurringService } from '../planning/interfaces/recurring-service.ts';
import type { IReadonlyHomeValueService } from '../home/interfaces/home-value-service.ts';
import type { IMonthlyReportService } from './interfaces/monthly-report-service.ts';
import type { MonthlyReport, NetWorthChange, ReportAlert } from './types/monthly-report.ts';

export class MonthlyReportService implements IMonthlyReportService {
  #readonlyNetWorthSnapshotStore: IReadonlyNetWorthSnapshotStore;
  #readonlyInvestmentActivityStore: IReadonlyInvestmentActivityStore;
  #readonlyAccountStore: IReadonlyAccountStore;
  #transactionReport: IReadonlyTransactionReport;
  #alertStore: IAlertStore;
  #budgetService: IReadonlyBudgetService;
  #allocationService: IReadonlyAllocationService;
  #budgetSettingsService: IReadonlyBudgetSettingsService;
  #trendService: IReadonlyTrendService;
  #recurringService: IReadonlyRecurringService;
  #homeValueService: IReadonlyHomeValueService;

  constructor({
    readonlyNetWorthSnapshotStore,
    readonlyInvestmentActivityStore,
    readonlyAccountStore,
    transactionReport,
    alertStore,
    budgetService,
    allocationService,
    budgetSettingsService,
    trendService,
    recurringService,
    homeValueService,
  }: {
    readonlyNetWorthSnapshotStore: IReadonlyNetWorthSnapshotStore;
    readonlyInvestmentActivityStore: IReadonlyInvestmentActivityStore;
    readonlyAccountStore: IReadonlyAccountStore;
    transactionReport: IReadonlyTransactionReport;
    /** The report's own alert is saved straight to the alerts table, as before. */
    alertStore: IAlertStore;
    budgetService: IReadonlyBudgetService;
    allocationService: IReadonlyAllocationService;
    budgetSettingsService: IReadonlyBudgetSettingsService;
    trendService: IReadonlyTrendService;
    recurringService: IReadonlyRecurringService;
    homeValueService: IReadonlyHomeValueService;
  }) {
    this.#readonlyNetWorthSnapshotStore = readonlyNetWorthSnapshotStore;
    this.#readonlyInvestmentActivityStore = readonlyInvestmentActivityStore;
    this.#readonlyAccountStore = readonlyAccountStore;
    this.#transactionReport = transactionReport;
    this.#alertStore = alertStore;
    this.#budgetService = budgetService;
    this.#allocationService = allocationService;
    this.#budgetSettingsService = budgetSettingsService;
    this.#trendService = trendService;
    this.#recurringService = recurringService;
    this.#homeValueService = homeValueService;
  }

  // Net worth at the start and end of the month, from the daily snapshots. The
  // start is the last snapshot before the 1st (or the first one in the month,
  // for the first month of history); the end is the last one in the month.
  #getNetWorthChange(from: string, to: string): NetWorthChange | null {
    const snapshots = this.#readonlyNetWorthSnapshotStore;
    const before = snapshots.getLastNetWorthSnapshotBefore(from) ?? snapshots.getFirstNetWorthSnapshotBetween(from, to);
    const after = snapshots.getLastNetWorthSnapshotOnOrBefore(to);
    if (!before || !after || after.date <= before.date) return null;
    const pick = (s: NetWorthSnapshotRow): NetWorthSnapshotRow => ({
      date: s.date,
      net_worth: s.net_worth,
      cash: s.cash,
      investments: s.investments,
      other_assets: s.other_assets,
      liabilities: s.liabilities,
    });
    const start = pick(before);
    const end = pick(after);
    const delta = (k: 'net_worth' | 'cash' | 'investments' | 'other_assets') => round2(end[k] - start[k]);
    return {
      start,
      end,
      change: delta('net_worth'),
      cash_change: delta('cash'),
      investments_change: delta('investments'),
      other_change: delta('other_assets'),
      // Positive when you owe less.
      debt_paid_down: round2(start.liabilities - end.liabilities),
    };
  }

  #getInvestmentMonth(from: string, to: string, nw: NetWorthChange | null) {
    const investmentActivity = this.#readonlyInvestmentActivityStore;
    const dividends = round2(investmentActivity.getInvestmentCashTotal('dividends', from, to) ?? 0);
    const deposits = round2(investmentActivity.getInvestmentCashTotal('deposits', from, to) ?? 0);
    const withdrawals = round2(investmentActivity.getInvestmentCashTotal('withdrawals', from, to) ?? 0);
    const hasAccounts = this.#readonlyAccountStore.getAccountsOfType(INVESTMENT_ACCOUNT_TYPES).length > 0;
    if (!hasAccounts) return null;
    const change = nw ? nw.investments_change : null;
    return {
      start: nw?.start.investments ?? null,
      end: nw?.end.investments ?? null,
      change,
      deposits,
      withdrawals,
      dividends,
      // What the market did: the change that money in or out doesn't explain.
      market_change: change == null ? null : round2(change - deposits + withdrawals),
    };
  }

  getMonthlyReport(month: string, today: string): MonthlyReport {
    const { from, to } = monthBounds(month);
    const prev = shiftMonth(month, -1);
    const budget = this.#budgetService;
    const summary = budget.getMonthSummary(month);
    const before = budget.getMonthSummary(prev);
    const savedPct = summary.income > 0 ? Math.round((summary.leftover / summary.income) * 100) : null;

    // Categories against their budgets, biggest spend first.
    const prevById = new Map(before.categories.map((c) => [c.id, c]));
    const categories = summary.categories
      .filter((c) => c.kind === 'expense' && (c.spent !== 0 || c.budget > 0))
      .map((c) => ({
        id: c.id,
        name: c.name,
        spent: c.spent,
        budget: c.budget,
        remaining: c.remaining,
        over: c.budget > 0 && c.spent > c.budget + 0.005,
        prev_spent: prevById.get(c.id)?.spent ?? 0,
      }))
      .sort((a, b) => b.spent - a.spent);
    const incomeRows = summary.categories
      .filter((c) => c.kind === 'income' && c.spent !== 0)
      .map((c) => ({ id: c.id, name: c.name, amount: c.spent }))
      .sort((a, b) => b.amount - a.amount);

    // Fixed bills (rent, subscriptions) vs everyday spending.
    const { bills } = this.#recurringService.getRecurring(to);
    const billTxnIds = new Set(bills.flatMap((b) => b.transaction_ids));
    const expenses = this.#transactionReport.getExpenseLinesBetween(from, to);
    const billsTotal = round2(
      expenses.filter((t) => billTxnIds.has(t.transaction_id)).reduce((s, t) => s + t.amount, 0),
    );

    const purchases = wholeTransactions(expenses);
    const byMerchant = new Map();
    for (const t of purchases) {
      const name = t.merchant_name || t.name;
      const m = byMerchant.get(name) ?? { name, amount: 0, count: 0 };
      m.amount += t.amount;
      m.count++;
      byMerchant.set(name, m);
    }
    const topMerchants = [...byMerchant.values()]
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5)
      .map((m) => ({ ...m, amount: round2(m.amount) }));
    const biggest = purchases
      .filter((t) => !billTxnIds.has(t.transaction_id))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 3)
      .map((t) => ({ name: t.merchant_name || t.name, amount: t.amount, date: t.date, category: t.category }));

    // Notable changes: category swings vs the month before, budgets blown,
    // and bills that went up during the month.
    const notable = [];
    for (const c of categories.filter((x) => x.over)) {
      notable.push({
        kind: 'over',
        category_id: c.id,
        text: `${c.name} went over budget by ${formatMoneyWholeAbs(c.spent - c.budget)} (${formatMoneyWholeAbs(c.spent)} of ${formatMoneyWholeAbs(c.budget)}).`,
      });
    }
    const trends = this.#trendService.getSpendingTrends(`${shiftMonth(month, 1)}-01`);
    for (const t of trends.callouts.filter((x) => x.period === 'last_month').slice(0, 4)) {
      notable.push({ kind: t.direction, category_id: t.category_id, text: t.text });
    }
    for (const b of bills) {
      const change = b.price_change;
      if (!change || change.on < from || change.on > to) continue;
      notable.push({
        kind: 'price',
        text: `${b.name} went up from $${change.from.toFixed(2)} to $${change.to.toFixed(2)}.`,
      });
    }

    const nw = this.#getNetWorthChange(from, to);
    const investments = this.#getInvestmentMonth(from, to, nw);
    const homes = this.#homeValueService.getHomeSummary();
    const home = homes.homes.length ? { value: homes.total_value, equity: homes.total_equity, as_of: 'today' } : null;

    const plan = this.#allocationService.suggestAllocations(month, { today });
    const leftover = {
      amount: plan.leftover,
      suggestions: plan.suggestions,
      applied: plan.applied ?? [],
      shortfall: plan.shortfall ?? null,
      owed: plan.owed,
    };

    const spentDiff = round2(summary.spent - before.spent);
    const parts = [
      `You brought in ${formatMoneyWholeAbs(summary.income)} and spent ${summary.spent < 0 ? '-' : ''}${formatMoneyWholeAbs(summary.spent)}`,
    ];
    parts[0] +=
      summary.leftover >= 0
        ? `, with ${formatMoneyWholeAbs(summary.leftover)}${savedPct != null ? ` (${savedPct}%)` : ''} left over.`
        : `, ${formatMoneyWholeAbs(summary.leftover)} more than you earned.`;
    if (summary.uncategorized_in >= 1)
      parts.push(
        `${formatMoneyWholeAbs(summary.uncategorized_in)} came in without a category, so it isn't counted as income.`,
      );
    if (plan.owed.still_owed > 0)
      parts.push(`${formatMoneyAbs(plan.owed.still_owed)} of what you paid is still owed to you.`);
    if (nw && Math.abs(nw.change) >= 1)
      parts.push(`Net worth ${nw.change >= 0 ? 'rose' : 'fell'} ${formatMoneyWholeAbs(nw.change)}.`);

    return {
      month,
      label: monthName(month),
      from,
      to,
      headline: parts.join(' '),
      totals: {
        income: summary.income,
        spent: summary.spent,
        budgeted: summary.budgeted,
        leftover: summary.leftover,
        saved_pct: savedPct,
        bills: billsTotal,
        everyday: round2(summary.spent - billsTotal),
        uncategorized_in: summary.uncategorized_in,
      },
      previous: {
        month: prev,
        label: monthName(prev),
        income: before.income,
        spent: before.spent,
        leftover: before.leftover,
        spent_change: spentDiff,
        spent_change_pct: before.spent > 0 ? Math.round((spentDiff / before.spent) * 100) : null,
      },
      categories,
      over_budget: categories.filter((c) => c.over).length,
      income: incomeRows,
      top_merchants: topMerchants,
      biggest,
      notable,
      net_worth: nw,
      investments,
      home,
      leftover,
      has_data: expenses.length > 0 || summary.income !== 0 || Boolean(nw),
    };
  }

  // The alert (and push) for a finished month. Tapping it opens the report.
  createMonthlyReportAlert(month: string, today: string): ReportAlert[] {
    const report = this.getMonthlyReport(month, today);
    if (!report.has_data) return [];
    const extras: string[] = [];
    if (report.over_budget)
      extras.push(`${report.over_budget} ${report.over_budget === 1 ? 'category' : 'categories'} over budget`);
    if (report.leftover.suggestions.length && !report.leftover.applied.length) {
      // Less than what was left over when rollover categories keep some of it.
      const what = report.leftover.amount < report.totals.leftover ? 'left to plan' : 'leftover';
      extras.push(`ideas for your ${formatMoneyWholeAbs(report.leftover.amount)} ${what} inside`);
    }
    const alert: Omit<NewAlert, 'data'> & { url: string } = {
      key: `report:${month}`,
      kind: 'report',
      title: `Your ${report.label} report`,
      body: report.headline + (extras.length ? ` ${extras.join(', ').replace(/^./, (c) => c.toUpperCase())}.` : ''),
      url: `#/report?month=${month}`,
    };
    const r = this.#alertStore.insertAlert({
      ...alert,
      data: JSON.stringify({ month, totals: report.totals, net_worth_change: report.net_worth?.change ?? null }),
    });
    return r.changes ? [{ id: Number(r.lastInsertRowid), ...alert }] : [];
  }

  // On the first days of a month, after the report hour: last month's report.
  // Days 2 and 3 catch a server that was off on the 1st; the key stops repeats.
  getDueReportMonth(parts: { date: string; hour: number }): string | null {
    const settings = this.#budgetSettingsService.getBudgetSettings();
    const day = Number(parts.date.slice(8));
    if (!settings.reportEnabled || day > 3 || (day === 1 && parts.hour < settings.reportHour)) return null;
    const month = shiftMonth(parts.date.slice(0, 7), -1);
    // Only once: don't re-create it if it was turned off and back on.
    if (this.#alertStore.hasAlertWithKey(`report:${month}`)) return null;
    return month;
  }
}
