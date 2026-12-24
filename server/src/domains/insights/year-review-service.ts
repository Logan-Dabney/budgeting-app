// The year in review: one look back at a year. It starts from the same month summaries as the
// monthly reports, with two differences that only matter over a year. What sinking funds paid counts
// as spending: a month's report leaves it out because the money was set aside earlier. And what
// came in without a category is left out, rather than taken off spending. Nothing is stored:
// correcting an old transaction corrects the year.
import { wholeTransactions } from '../transactions/split-service.ts';
import { merchantKey } from '../planning/recurring-service.ts';
import { compareSpending, describeChangedAmounts } from './trend-service.ts';
import {
  fromSqliteUtcTime,
  lastDayOfMonth,
  monthBounds,
  monthName,
  monthNumber,
  monthOf,
  monthsBetween,
  shiftMonth,
  shortDate,
  yearOf,
} from '../../utils/dates.ts';
import { round2, sumMoney, toCents, formatMoneyWholeAbs } from '../../utils/money.ts';
import {
  UNCATEGORIZED,
  YEAR_REVIEW_CHANGE,
  YEAR_REVIEW_CHANGES_EACH_WAY,
  YEAR_REVIEW_LAST_DAY,
  YEAR_REVIEW_LIST_LENGTH,
  YEAR_REVIEW_MAX_UNCATEGORIZED,
  YEAR_REVIEW_MIN_MONTHS,
} from '../../config/constants.ts';
import type { IAlertStore } from '../../db/interfaces/alert-store.ts';
import type { IReadonlyTransactionReport } from '../../db/interfaces/transaction-report.ts';
import type { IReadonlyTransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { NewAlert } from '../../db/types/alert.ts';
import type { ExpenseLineWithCategory } from '../../db/types/transaction-report.ts';
import type { IReadonlyHistoryLoadService } from '../accounts/interfaces/history-load-service.ts';
import type { IReadonlyBudgetService } from '../budget/interfaces/budget-service.ts';
import type { IReadonlyBudgetSettingsService } from '../budget/interfaces/budget-settings-service.ts';
import type { MonthSummary } from '../budget/types/budget.ts';
import type { IReadonlyDateService } from '../dates/interfaces/date-service.ts';
import type { IReadonlyRecurringService } from '../planning/interfaces/recurring-service.ts';
import type { IReadonlyNetWorthService } from './interfaces/net-worth-service.ts';
import type { IYearReviewService } from './interfaces/year-review-service.ts';
import type { ReportAlert } from './types/monthly-report.ts';
import type { YearChange, YearComparison, YearNetWorth, YearReview } from '../../../../shared/types/year-review.ts';

/** One month as the year counts it. */
type CountedMonth = {
  month: string;
  income: number;
  spent: number;
  from_funds: number;
  uncategorized_in: number;
  /** Spending by category id. */
  categories: Map<number, { name: string; spent: number }>;
};

function countMonth(s: MonthSummary): CountedMonth {
  const categories = new Map<number, { name: string; spent: number }>();
  for (const c of s.categories) {
    if (c.kind !== 'expense') continue;
    const spent = c.spent + (c.from_funds ?? 0) + (c.name === UNCATEGORIZED ? s.uncategorized_in : 0);
    categories.set(c.id, { name: c.name, spent: round2(spent) });
  }
  return {
    month: s.month,
    income: s.income,
    spent: round2(s.spent + s.from_funds + s.uncategorized_in),
    from_funds: s.from_funds,
    uncategorized_in: s.uncategorized_in,
    categories,
  };
}

function sumCategories(months: CountedMonth[]): Map<number, { name: string; spent: number }> {
  const totals = new Map<number, { name: string; spent: number }>();
  for (const m of months)
    for (const [id, c] of m.categories)
      totals.set(id, { name: c.name, spent: round2((totals.get(id)?.spent ?? 0) + c.spent) });
  return totals;
}

function getUncategorizedMonth(months: CountedMonth[]): YearReview['uncategorized'] {
  const [most] = months.filter((m) => m.uncategorized_in > 0).sort((a, b) => b.uncategorized_in - a.uncategorized_in);
  const id = most && [...most.categories].find(([, c]) => c.name === UNCATEGORIZED)?.[0];
  return id === undefined ? null : { category_id: id, month: most.month };
}

// The categories that moved a lot, the biggest moves first, at most a few each way.
function getChanges(now: CountedMonth[], before: CountedMonth[], previousYear: number): YearChange[] {
  const earlier = sumCategories(before);
  const when = now.length === 12 ? `in ${previousYear}` : `in those months of ${previousYear}`;
  const changes = [...sumCategories(now)].flatMap(([id, c]) => {
    const was = earlier.get(id)?.spent ?? 0;
    // More refunded than spent: there is no "25% less" to say.
    if (c.spent < 0 || was < 0) return [];
    const change = compareSpending(c.spent, was, YEAR_REVIEW_CHANGE);
    if (!change) return [];
    const text = describeChangedAmounts({ ...change, name: c.name, now: c.spent, before: was }, when);
    return [{ category_id: id, direction: change.direction, text, diff: Math.abs(change.diff) }];
  });
  changes.sort((a, b) => b.diff - a.diff);
  return (['up', 'down'] as const).flatMap((direction) =>
    changes
      .filter((c) => c.direction === direction)
      .slice(0, YEAR_REVIEW_CHANGES_EACH_WAY)
      .map(({ diff: _, ...c }) => c),
  );
}

function compareYears(
  year: number,
  pairs: { now: CountedMonth; before: CountedMonth }[],
  isWhole: boolean,
): YearComparison | null {
  if (!pairs.length) return null;
  const now = pairs.map((p) => p.now);
  const before = pairs.map((p) => p.before);
  return {
    year: year - 1,
    from_month: now[0].month,
    to_month: now[now.length - 1].month,
    is_whole: isWhole,
    spent: sumMoney(now, (m) => m.spent),
    previous_spent: sumMoney(before, (m) => m.spent),
    changes: getChanges(now, before, year - 1),
  };
}

const nameOf = (t: ExpenseLineWithCategory): string => t.merchant_name || t.name;
// The same place under every spelling its bank uses ("SHELL 0123", "SHELL 0456").
const placeOf = (t: ExpenseLineWithCategory): string => merchantKey(t) || t.name;

// Purchases without the ones refunded in full: the same amount back from the same place, later on.
function withoutRefunded(purchases: ExpenseLineWithCategory[]): ExpenseLineWithCategory[] {
  const keyOf = (t: ExpenseLineWithCategory) => `${placeOf(t)}:${Math.abs(toCents(t.amount))}`;
  const refunds = new Map<string, string[]>();
  for (const t of purchases) if (t.amount < 0) refunds.set(keyOf(t), [...(refunds.get(keyOf(t)) ?? []), t.date].sort());
  return purchases
    .filter((t) => t.amount > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
    .filter((t) => {
      const dates = refunds.get(keyOf(t)) ?? [];
      const i = dates.findIndex((d) => d >= t.date);
      if (i < 0) return true;
      dates.splice(i, 1);
      return false;
    });
}

function getTopPlaces(purchases: ExpenseLineWithCategory[]): YearReview['top_places'] {
  const places = new Map<string, { name: string; amount: number; count: number }>();
  for (const t of purchases) {
    const place = places.get(placeOf(t)) ?? { name: nameOf(t), amount: 0, count: 0 };
    place.amount += t.amount;
    if (t.amount > 0) place.count++;
    places.set(placeOf(t), place);
  }
  return [...places.values()]
    .map((p) => ({ ...p, amount: round2(p.amount) }))
    .filter((p) => p.amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, YEAR_REVIEW_LIST_LENGTH);
}

export class YearReviewService implements IYearReviewService {
  #readonlyTransactionStore: IReadonlyTransactionStore;
  #transactionReport: IReadonlyTransactionReport;
  #alertStore: IAlertStore;
  #budgetService: IReadonlyBudgetService;
  #budgetSettingsService: IReadonlyBudgetSettingsService;
  #recurringService: IReadonlyRecurringService;
  #netWorthService: IReadonlyNetWorthService;
  #historyLoadService: IReadonlyHistoryLoadService;
  #dateService: IReadonlyDateService;

  constructor({
    readonlyTransactionStore,
    transactionReport,
    alertStore,
    budgetService,
    budgetSettingsService,
    recurringService,
    netWorthService,
    historyLoadService,
    dateService,
  }: {
    readonlyTransactionStore: IReadonlyTransactionStore;
    transactionReport: IReadonlyTransactionReport;
    /** The review's own alert is saved straight to the alerts table, as the monthly report's is. */
    alertStore: IAlertStore;
    budgetService: IReadonlyBudgetService;
    budgetSettingsService: IReadonlyBudgetSettingsService;
    recurringService: IReadonlyRecurringService;
    netWorthService: IReadonlyNetWorthService;
    historyLoadService: IReadonlyHistoryLoadService;
    dateService: IReadonlyDateService;
  }) {
    this.#readonlyTransactionStore = readonlyTransactionStore;
    this.#transactionReport = transactionReport;
    this.#alertStore = alertStore;
    this.#budgetService = budgetService;
    this.#budgetSettingsService = budgetSettingsService;
    this.#recurringService = recurringService;
    this.#netWorthService = netWorthService;
    this.#historyLoadService = historyLoadService;
    this.#dateService = dateService;
  }

  // The year's months that are over, from the first with a transaction on.
  #getFinishedMonths(year: number, today: string): string[] {
    const firstDate = this.#readonlyTransactionStore.getFirstSharedTransactionDate();
    if (!firstDate) return [];
    return Array.from({ length: 12 }, (_, i) => shiftMonth(`${year}-01`, i)).filter(
      (m) => m >= monthOf(firstDate) && m < monthOf(today),
    );
  }

  getYearReview(year: number, today: string): YearReview {
    const isCurrent = yearOf(today) === year;
    const months = this.#getFinishedMonths(year, today).map((m) => countMonth(this.#budgetService.getMonthSummary(m)));
    const history = this.#budgetService.getShortestHistory();
    const full = months.filter((m) => history && m.month >= history.first_full_month);

    const income = sumMoney(months, (m) => m.income);
    const spent = sumMoney(months, (m) => m.spent);
    const leftover = round2(income - spent);
    const pairs = history ? this.#pairWithYearBefore(months, history.first_full_month) : [];
    const comparison = compareYears(year, pairs, pairs.length === months.length);

    const lines = months.length
      ? this.#transactionReport.getExpenseLinesBetween(
          `${months[0].month}-01`,
          lastDayOfMonth(months[months.length - 1].month),
        )
      : [];
    const { transaction_ids: billIds } = this.#recurringService.getPastBills(
      months.map((m) => lastDayOfMonth(m.month)),
      today,
    );
    const bills = sumMoney(
      lines.filter((t) => billIds.has(t.transaction_id)),
      (t) => t.amount,
    );
    // What came in without a category isn't a refund from anywhere.
    const purchases = wholeTransactions(
      lines.filter((t) => !billIds.has(t.transaction_id) && !(t.category === UNCATEGORIZED && t.amount < 0)),
    );
    const biggest = withoutRefunded(purchases)
      .sort((a, b) => b.amount - a.amount)
      .slice(0, YEAR_REVIEW_LIST_LENGTH)
      .map((t) => ({ name: nameOf(t), amount: t.amount, date: t.date, category: t.category }));

    const previous = comparison?.is_whole ? sumCategories(pairs.map((p) => p.before)) : null;
    const categories = [...sumCategories(months)]
      .map(([id, c]) => ({
        id,
        name: c.name,
        spent: c.spent,
        monthly_average: round2(c.spent / months.length),
        previous_spent: previous ? (previous.get(id)?.spent ?? 0) : null,
      }))
      .filter((c) => c.spent !== 0 || c.previous_spent)
      .sort((a, b) => b.spent - a.spent);

    const pct = this.#getLeftoverPct(full);
    const netWorth = this.#getNetWorth(year, isCurrent ? today : `${year}-12-31`);
    const totals = {
      income,
      spent,
      leftover,
      leftover_pct: pct,
      leftover_pct_from: pct === null ? null : full[0].month,
      bills,
      everyday: round2(spent - bills),
      from_funds: sumMoney(months, (m) => m.from_funds),
      uncategorized_in: sumMoney(months, (m) => m.uncategorized_in),
    };
    return {
      year,
      is_current: isCurrent,
      has_data: months.some((m) => m.income !== 0 || m.spent !== 0),
      headline: this.#getHeadline(year, totals, months[0]?.month, comparison, netWorth),
      months: months.map((m) => ({
        month: m.month,
        income: m.income,
        spent: m.spent,
        leftover: round2(m.income - m.spent),
        from_funds: m.from_funds,
        uncategorized_in: m.uncategorized_in,
      })),
      totals,
      uncategorized: getUncategorizedMonth(months),
      categories,
      comparison,
      short_history:
        history && months.length && history.first_full_month > shiftMonth(months[0].month, -12)
          ? { name: history.name, first_date: history.first_date }
          : null,
      biggest,
      top_places: getTopPlaces(purchases),
      net_worth: netWorth,
    };
  }

  #getLeftoverPct(full: CountedMonth[]): number | null {
    const income = sumMoney(full, (m) => m.income);
    if (income <= 0) return null;
    if (sumMoney(full, (m) => m.uncategorized_in) > income * YEAR_REVIEW_MAX_UNCATEGORIZED) return null;
    return Math.round(((income - sumMoney(full, (m) => m.spent)) / income) * 100);
  }

  // The months that are full in both years, each with the one a year earlier. Empty with too few to compare.
  #pairWithYearBefore(months: CountedMonth[], firstFullMonth: string): { now: CountedMonth; before: CountedMonth }[] {
    const comparable = months.filter((m) => shiftMonth(m.month, -12) >= firstFullMonth);
    if (comparable.length < YEAR_REVIEW_MIN_MONTHS) return [];
    const pairs = comparable.map((m) => ({
      now: m,
      before: countMonth(this.#budgetService.getMonthSummary(shiftMonth(m.month, -12))),
    }));
    // A month with nothing at all in it is a gap in the history, not a cheap month: stop where this year's
    // history does, and start after the last gap before that.
    const isEmpty = (m: CountedMonth) => m.income === 0 && m.spent === 0;
    const upToEnd = pairs.slice(0, pairs.findLastIndex((p) => !isEmpty(p.now)) + 1);
    const whole = upToEnd.slice(upToEnd.findLastIndex((p) => isEmpty(p.now) || isEmpty(p.before)) + 1);
    return whole.length < YEAR_REVIEW_MIN_MONTHS ? [] : whole;
  }

  #getNetWorth(year: number, to: string): YearNetWorth | null {
    const change = this.#netWorthService.getNetWorthChange(monthBounds(`${year}-01`).from, to);
    if (!change) return null;
    const { start, end, ...moved } = change;
    return {
      start: { date: start.date, net_worth: start.net_worth },
      end: { date: end.date, net_worth: end.net_worth },
      ...moved,
      accounts_added: this.#netWorthService.getAccountsAddedBetween(start.date, end.date),
    };
  }

  #getHeadline(
    year: number,
    totals: YearReview['totals'],
    firstMonth: string | undefined,
    comparison: YearComparison | null,
    netWorth: YearNetWorth | null,
  ): string {
    // A percent of only part of the months would read as the whole year's.
    const pct =
      totals.leftover_pct !== null && totals.leftover_pct_from === firstMonth ? ` (${totals.leftover_pct}%)` : '';
    const parts = [
      `You brought in ${formatMoneyWholeAbs(totals.income)} and spent ${totals.spent < 0 ? '-' : ''}${formatMoneyWholeAbs(totals.spent)}` +
        (totals.leftover >= 0
          ? `, with ${formatMoneyWholeAbs(totals.leftover)}${pct} left over.`
          : totals.uncategorized_in > -totals.leftover
            ? '.' // With its pay left uncategorized, a year isn't overspent.
            : `, ${formatMoneyWholeAbs(totals.leftover)} more than you earned.`),
    ];
    if (totals.uncategorized_in >= 1)
      parts.push(
        `${formatMoneyWholeAbs(totals.uncategorized_in)} came in without a category, so it isn't counted as income.`,
      );
    if (comparison) {
      const diff = comparison.spent - comparison.previous_spent;
      const size = `${formatMoneyWholeAbs(diff)} ${diff > 0 ? 'more' : 'less'}`;
      const months = `${monthName(comparison.from_month)} to ${monthName(comparison.to_month)}`;
      if (Math.abs(diff) < 1) parts.push(`That's about what you spent in the same months of ${comparison.year}.`);
      else if (monthsBetween(comparison.from_month, comparison.to_month) === 11)
        parts.push(`You spent ${size} than in ${comparison.year}.`);
      else parts.push(`From ${months}, you spent ${size} than in ${comparison.year}.`);
    }
    // With accounts added or made private, the change isn't all growth: the screen says which.
    if (
      netWorth &&
      !netWorth.accounts_added.length &&
      !netWorth.went_private.length &&
      Math.abs(netWorth.change) >= 1
    ) {
      const since = netWorth.start.date >= `${year}-01-01` ? ` since ${shortDate(netWorth.start.date)}` : '';
      parts.push(`Net worth ${netWorth.change > 0 ? 'rose' : 'fell'} ${formatMoneyWholeAbs(netWorth.change)}${since}.`);
    }
    return parts.join(' ');
  }

  createYearReviewAlert(year: number, today: string): ReportAlert[] {
    const review = this.getYearReview(year, today);
    if (!review.has_data) return [];
    const alert: Omit<NewAlert, 'data'> & { url: string } = {
      key: `year:${year}`,
      kind: 'report',
      title: `Your ${year} in review`,
      body: review.headline,
      url: `#/year?year=${year}`,
    };
    const r = this.#alertStore.insertAlert({ ...alert, data: JSON.stringify({ year, totals: review.totals }) });
    return r.changes ? [{ id: Number(r.lastInsertRowid), ...alert }] : [];
  }

  // From January 2 (the 1st has December's report), at the report's hour, until January 8 for a
  // server that was off. The checks go from cheap to dear: this runs every few minutes.
  getDueReviewYear(parts: { date: string; hour: number }): number | null {
    const day = Number(parts.date.slice(8));
    if (monthNumber(parts.date) !== 1 || day < 2 || day > YEAR_REVIEW_LAST_DAY) return null;
    const settings = this.#budgetSettingsService.getBudgetSettings();
    if (!settings.reportEnabled || parts.hour < settings.reportHour) return null;
    const year = yearOf(parts.date) - 1;
    if (this.#alertStore.hasAlertWithKey(`year:${year}`)) return null;
    // December's report went out late, today: one look back a day.
    const report = this.#alertStore.getAlertWithKey(`report:${year}-12`);
    if (report && this.#dateService.getLocalParts(fromSqliteUtcTime(report.created_at)).date === parts.date)
      return null;
    if (this.#historyLoadService.isHistoryLoading()) return null;
    const history = this.#budgetService.getShortestHistory();
    if (!history || history.first_full_month > shiftMonth(`${year}-12`, 1 - YEAR_REVIEW_MIN_MONTHS)) return null;
    return year;
  }
}
