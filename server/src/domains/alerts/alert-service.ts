// Alerts (category near its limit, large charges, price increases, low balance ahead, new
// subscriptions, refunds), each of which can be turned off in the budget settings, a bank that
// needs signing in to again (always on: every other alert depends on its data), the weekly digest,
// and the alerts inbox. New alerts go to the phones through the push service.
import { addDays, weekStart, daysBetween, daysInMonth, shortDate } from '../../utils/dates.ts';
import { merchantKey } from '../planning/recurring-service.ts';
import { wholeTransactions } from '../transactions/split-service.ts';
import { needsSignIn } from '../accounts/sync-service.ts';
import { findLowBalance } from '../planning/calendar-service.ts';
import { round2, formatMoneyAbs, formatMoneyWholeAbs, sumMoney } from '../../utils/money.ts';
import { OWED_REMINDER_DAYS, OWNER_ALERT_KINDS } from '../../config/constants.ts';
import type { PersonRole } from '../../../../shared/types/people.ts';
import type { IAlertStore } from '../../db/interfaces/alert-store.ts';
import type { IReadonlyLinkStore } from '../../db/interfaces/link-store.ts';
import type { ExpenseLineWithCategory } from '../../db/types/transaction-report.ts';
import type { IReadonlyAlertReport } from '../../db/interfaces/alert-report.ts';
import type { IReadonlyOwedReport } from '../../db/interfaces/owed-report.ts';
import type { IReadonlyTransactionReport } from '../../db/interfaces/transaction-report.ts';
import type { IReadonlyTransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { IPushService } from './interfaces/push-service.ts';
import type { IReadonlyHistoryLoadService } from '../accounts/interfaces/history-load-service.ts';
import type { IReadonlyBudgetService } from '../budget/interfaces/budget-service.ts';
import type { IReadonlyBudgetSettingsService } from '../budget/interfaces/budget-settings-service.ts';
import type { BudgetSettings } from '../budget/types/budget-settings.ts';
import type { IReadonlyRecurringService } from '../planning/interfaces/recurring-service.ts';
import type { Recurring, RecurringItem } from '../planning/types/recurring.ts';
import type { IReadonlyPaycheckPlanService } from '../planning/interfaces/paycheck-plan-service.ts';
import type { IReadonlyCalendarService } from '../planning/interfaces/calendar-service.ts';
import type { IReadonlyPaybackService } from '../transactions/interfaces/payback-service.ts';
import type { IAlertService } from './interfaces/alert-service.ts';
import type { AlertCandidate, RaisedAlert, InboxAlert, WeeklyDigest } from './types/alert.ts';

// How far ahead the low balance alert looks.
const LOW_BALANCE_DAYS = 14;
// A repeating charge counts as a new subscription only if its first charge is this recent, so
// turning the alert on (or the first sync) doesn't announce every bill at once. A monthly one is
// found at its third charge, when the first is about 60 days old, so this leaves room for that
// and a late sync.
const NEW_SUBSCRIPTION_DAYS = 100;

const getHiddenKinds = (role: PersonRole) => (role === 'owner' ? [] : OWNER_ALERT_KINDS);

/** The end of the weekly notification: who still owes you. '' when nobody has for long. */
function getOwedSentence(owed: WeeklyDigest['still_owed']): string {
  if (!owed.length) return '';
  const total = formatMoneyAbs(sumMoney(owed, (o) => o.amount));
  const people = new Set(owed.map((o) => o.owed_by));
  if (people.size > 1) return ` ${people.size} people still owe you ${total}.`;
  return ` ${owed[0].owed_by} still owes you ${total}${owed.length === 1 ? ` for ${owed[0].name}` : ''}.`;
}

export class AlertService implements IAlertService {
  #alertStore: IAlertStore;
  #alertReport: IReadonlyAlertReport;
  #transactionReport: IReadonlyTransactionReport;
  #owedReport: IReadonlyOwedReport;
  #readonlyTransactionStore: IReadonlyTransactionStore;
  #readonlyLinkStore: IReadonlyLinkStore;
  #paybackService: IReadonlyPaybackService;
  #pushService: IPushService;
  #budgetService: IReadonlyBudgetService;
  #budgetSettingsService: IReadonlyBudgetSettingsService;
  #recurringService: IReadonlyRecurringService;
  #calendarService: IReadonlyCalendarService;
  #paycheckPlanService: IReadonlyPaycheckPlanService;
  #readonlyHistoryLoadService: IReadonlyHistoryLoadService;

  constructor({
    alertStore,
    alertReport,
    transactionReport,
    owedReport,
    readonlyTransactionStore,
    readonlyLinkStore,
    paybackService,
    pushService,
    budgetService,
    budgetSettingsService,
    recurringService,
    calendarService,
    paycheckPlanService,
    readonlyHistoryLoadService,
  }: {
    alertStore: IAlertStore;
    alertReport: IReadonlyAlertReport;
    transactionReport: IReadonlyTransactionReport;
    owedReport: IReadonlyOwedReport;
    readonlyTransactionStore: IReadonlyTransactionStore;
    readonlyLinkStore: IReadonlyLinkStore;
    paybackService: IReadonlyPaybackService;
    pushService: IPushService;
    budgetService: IReadonlyBudgetService;
    budgetSettingsService: IReadonlyBudgetSettingsService;
    recurringService: IReadonlyRecurringService;
    calendarService: IReadonlyCalendarService;
    paycheckPlanService: IReadonlyPaycheckPlanService;
    readonlyHistoryLoadService: IReadonlyHistoryLoadService;
  }) {
    this.#alertStore = alertStore;
    this.#alertReport = alertReport;
    this.#transactionReport = transactionReport;
    this.#owedReport = owedReport;
    this.#readonlyTransactionStore = readonlyTransactionStore;
    this.#readonlyLinkStore = readonlyLinkStore;
    this.#paybackService = paybackService;
    this.#pushService = pushService;
    this.#budgetService = budgetService;
    this.#budgetSettingsService = budgetSettingsService;
    this.#recurringService = recurringService;
    this.#calendarService = calendarService;
    this.#paycheckPlanService = paycheckPlanService;
    this.#readonlyHistoryLoadService = readonlyHistoryLoadService;
  }

  // ---- The alerts inbox ------------------------------------------------------------

  getAlertInbox(role: PersonRole, limit: unknown): { unread: number; alerts: InboxAlert[] } {
    const hiddenKinds = getHiddenKinds(role);
    const rows = this.#alertStore
      .getAlertsNewestFirst(Math.min(Number(limit) || 50, 200), hiddenKinds)
      .map((a) => ({ ...a, data: a.data ? JSON.parse(a.data) : null, read: Boolean(a.read) }));
    return { unread: this.#alertStore.getUnreadAlertCount(hiddenKinds), alerts: rows };
  }

  // Routes get only read-only stores, so the inbox's one write comes through here.
  markAllAlertsRead(role: PersonRole): void {
    this.#alertStore.markAllAlertsRead(getHiddenKinds(role));
  }

  // ---- Raising alerts ----------------------------------------------------------------

  addAlerts(candidates: AlertCandidate[]): RaisedAlert[] {
    const created = [];
    for (const a of candidates) {
      const r = this.#alertStore.insertAlert({
        key: a.key,
        kind: a.kind,
        title: a.title,
        body: a.body,
        data: a.data ? JSON.stringify(a.data) : null,
        url: a.url ?? null,
      });
      if (r.changes) created.push({ id: Number(r.lastInsertRowid), ...a });
    }
    return created;
  }

  checkAlerts(today: string, { recurring }: { recurring?: Recurring } = {}): RaisedAlert[] {
    const settings = this.#budgetSettingsService.getBudgetSettings();
    const candidates: AlertCandidate[] = this.#getSignInAlerts();

    const rec = recurring ?? this.#recurringService.getRecurring(today);
    const { bills } = rec;
    const billTxnIds = new Set(bills.flatMap((b) => b.transaction_ids));

    if (settings.budgetAlertsEnabled) candidates.push(...this.#getBudgetAlerts(today, billTxnIds, settings));
    if (settings.largeAlertsEnabled) candidates.push(...this.#getLargeChargeAlerts(today, billTxnIds, settings));
    if (settings.priceAlertsEnabled) candidates.push(...this.#getPriceAlerts(today, bills));
    // With only a new bank's first 30 days or so in, every old bill looks new.
    if (settings.subscriptionAlertsEnabled && !this.#readonlyHistoryLoadService.isHistoryLoading())
      candidates.push(...this.#getNewSubscriptionAlerts(today, bills));
    if (settings.refundAlertsEnabled) candidates.push(...this.#getRefundAlerts(today, settings));
    // With only those days in, pay is found before the monthly bills are.
    if (settings.paycheckAlertsEnabled && !this.#readonlyHistoryLoadService.isHistoryLoading())
      candidates.push(...this.#getPaycheckAlerts(today, rec));
    // Checking is projected to run low in the next two weeks. One alert per dip
    // (keyed by the day it starts), so it isn't repeated every day until then.
    const low = settings.lowBalanceAlertsEnabled ? this.#getLowBalanceWarning(today, rec, settings) : null;
    if (low) candidates.push(low);

    return this.addAlerts(candidates);
  }

  // A bank whose sign-in expired, once each time it does: keyed by its last good sync, which only
  // moves on after someone has signed in again.
  #getSignInAlerts(): AlertCandidate[] {
    return this.#readonlyLinkStore
      .getBankLinksOldestFirst()
      .filter(needsSignIn)
      .map((link) => ({
        key: `signin:${link.item_id}:${link.last_synced_at ?? 'never'}`,
        kind: 'signin' as const,
        title: `${link.institution_name || 'A bank'} needs you to sign in again`,
        body: 'It has stopped updating, so your budgets and balances are missing anything new. Signing in keeps everything already here.',
        url: `#/settings/accounts?bank=${encodeURIComponent(link.item_id)}`,
      }));
  }

  // Categories near or over their budget this month. Categories that only hold
  // a fixed bill so far (rent on the 1st) aren't worth an alert. A rollover category
  // counts against what it has available (its budget plus what it carried in).
  #getBudgetAlerts(today: string, billTxnIds: Set<string>, settings: BudgetSettings): AlertCandidate[] {
    const month = today.slice(0, 7);
    const candidates: AlertCandidate[] = [];
    const summary = this.#budgetService.getMonthSummary(month);
    const monthTxns = this.#alertReport.getLineCategoriesBetween(`${month}-01`, `${month}-31`);
    const daysLeft = daysInMonth(month) - Number(today.slice(8));
    const threshold = settings.budgetAlertPercent / 100;
    for (const c of summary.categories) {
      if (c.kind !== 'expense' || (c.budget <= 0 && !c.carried)) continue;
      // Carried-in overspending can leave nothing available: then any spending is over.
      const pct = c.available > 0 ? c.spent / c.available : c.spent > 0 ? Infinity : 0;
      const level = pct > 1.001 ? 'over' : pct >= threshold ? 'near' : null;
      if (!level) continue;
      if (monthTxns.filter((t) => t.category_id === c.id).every((t) => billTxnIds.has(t.transaction_id))) continue;
      candidates.push({
        key: `budget:${month}:${c.id}:${level}`,
        kind: 'budget',
        title:
          level === 'over' ? `${c.name} is over budget` : `${c.name} is at ${Math.round(pct * 100)}% of its budget`,
        body: `${formatMoneyAbs(c.spent)} of ${formatMoneyWholeAbs(Math.max(0, c.available))} spent, ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left this month.`,
        url: `#/activity?category_id=${c.id}&month=${month}`,
      });
    }
    return candidates;
  }

  // Large charges in the last 3 days (older ones were already seen, or came in with the first sync).
  #getLargeChargeAlerts(today: string, billTxnIds: Set<string>, settings: BudgetSettings): AlertCandidate[] {
    const candidates: AlertCandidate[] = [];
    const large = this.#alertReport.getLargeChargesSince(settings.largeChargeAmount, addDays(today, -3));
    for (const t of large) {
      if (billTxnIds.has(t.transaction_id)) continue; // expected bills like rent
      candidates.push({
        key: `large:${t.transaction_id}`,
        kind: 'large',
        title: `Large charge: ${formatMoneyAbs(t.amount)}`,
        body: `${t.merchant_name || t.name}${t.category ? ` · ${t.category}` : ''}${t.pending ? ' · pending' : ''}`,
        url: `#/activity?month=${t.date.slice(0, 7)}`,
      });
    }
    return candidates;
  }

  // A subscription or bill that just went up.
  #getPriceAlerts(today: string, bills: RecurringItem[]): AlertCandidate[] {
    const candidates: AlertCandidate[] = [];
    for (const b of bills) {
      if (!b.price_change || b.price_change.on < addDays(today, -7)) continue;
      candidates.push({
        key: `price:${b.key}:${b.price_change.on}`,
        kind: 'price',
        title: `${b.name} went up`,
        body: `${formatMoneyAbs(b.price_change.from)} → ${formatMoneyAbs(b.price_change.to)} (${b.cadence_label.toLowerCase()}).`,
        url: '#/insights',
      });
    }
    return candidates;
  }

  // A repeating charge bill detection just found, once per bill (keyed by the bill).
  #getNewSubscriptionAlerts(today: string, bills: RecurringItem[]): AlertCandidate[] {
    const since = addDays(today, -NEW_SUBSCRIPTION_DAYS);
    return bills
      .filter((b) => b.first_date >= since)
      .map((b) => ({
        key: `subscription:${b.key}`,
        kind: 'subscription' as const,
        title: `New subscription: ${b.name}`,
        body: `${formatMoneyAbs(b.amount)} ${b.cadence_label.toLowerCase()}, next on ${shortDate(b.next_date)}.`,
        url: '#/insights?view=bills',
      }));
  }

  // Money back from a merchant in the last 3 days, so a return can be checked off. Money that may be what
  // someone owes you asks that instead, where Budget links it.
  #getRefundAlerts(today: string, settings: BudgetSettings): AlertCandidate[] {
    const refunds = this.#alertReport.getRefundsSince(settings.refundAlertAmount, addDays(today, -3));
    if (!refunds.length) return [];
    const matches = this.#paybackService.getPaybackMatches();
    return refunds.map((t) => {
      const match = matches.find((m) => m.transaction_id === t.transaction_id);
      const alert = { key: `refund:${t.transaction_id}`, kind: 'refund' as const };
      const from = t.merchant_name || t.name;
      if (match)
        return {
          ...alert,
          title: match.same_amount
            ? `Is this ${match.owed_by}'s ${formatMoneyAbs(match.remaining)}?`
            : `Is this ${formatMoneyAbs(match.unused)} from ${match.owed_by}?`,
          body: `${from}. They owe you for ${match.charge_name}. Link it on Budget.`,
          url: `#/budget?owed=${encodeURIComponent(match.transaction_id)}`,
        };
      return {
        ...alert,
        title: `Refund: ${formatMoneyAbs(t.amount)} back`,
        body: `${from}${t.category ? ` · ${t.category}` : ''}`,
        url: `#/activity?month=${t.date.slice(0, 7)}`,
      };
    });
  }

  // A paycheck that came in over the last 3 days: what it covers before the next one, and what's left to
  // use. One alert per payday, also when two people are paid that day.
  #getPaycheckAlerts(today: string, recurring: Recurring): AlertCandidate[] {
    const paychecks = this.#paycheckPlanService.getPaychecksSince(addDays(today, -3), recurring);
    if (!paychecks.length) return [];
    const plan = this.#paycheckPlanService.getPaycheckPlan(today, { recurring });
    const now = plan.periods[0];
    if (!plan.has_paydays || !now) return [];
    const until = shortDate(now.to);
    const shortage = plan.shortage_before_payday;
    const isShort = shortage !== null && shortage.amount >= 1;
    const latest = paychecks.map((p) => p.date).sort()[paychecks.length - 1];
    // The ones before it had their own alert.
    const names = [...new Set(paychecks.filter((p) => p.date === latest).map((p) => p.name))];
    const parts = [`${names.join(' and ')}.`];
    if (isShort && shortage.bill)
      parts.push(
        `The biggest bill by then is ${shortage.bill.name} (${formatMoneyWholeAbs(shortage.bill.amount)}), due ${shortDate(shortage.bill.date)}.`,
      );
    else if (now.bills.length) parts.push(`Bills until ${until} come to ${formatMoneyWholeAbs(now.bills_total)}.`);
    if (now.funds >= 1) parts.push(`${formatMoneyWholeAbs(now.funds)} is for sinking funds.`);
    if (now.keep >= 1)
      parts.push(
        `Keep ${formatMoneyWholeAbs(now.keep)} for later${now.keep_for ? ` (${now.keep_for.name}, due ${shortDate(now.keep_for.date)})` : ''}.`,
      );
    for (const p of plan.awaited)
      parts.push(`${p.name} (${formatMoneyWholeAbs(p.amount)}) isn't in yet and isn't counted.`);
    return [
      {
        key: `paycheck:${latest}`,
        kind: 'paycheck',
        title: isShort
          ? `Paycheck in, but checking could be ${formatMoneyWholeAbs(shortage.amount)} short by ${shortDate(shortage.date)}`
          : `Paycheck in: ${formatMoneyWholeAbs(now.left)} left to use until ${until}`,
        body: parts.join(' '),
        url: '#/insights?view=bills&by=paycheck',
      },
    ];
  }

  #getLowBalanceWarning(today: string, recurring: Recurring, settings: BudgetSettings): AlertCandidate | null {
    const projection = this.#calendarService.getBalanceProjection(today, addDays(today, LOW_BALANCE_DAYS), {
      recurring,
    });
    if (projection.accounts.length === 0) return null;
    const low = findLowBalance(projection, settings.lowBalanceAmount);
    if (!low) return null;
    const when = shortDate(low.date);
    const biggest = [...low.bills].sort((a, b) => b.amount - a.amount)[0];
    const parts = [];
    if (biggest) parts.push(`${biggest.name} (${formatMoneyAbs(biggest.amount)}) is due ${shortDate(biggest.date)}.`);
    if (low.payday) parts.push(`Next paycheck ${shortDate(low.payday.date)}.`);
    parts.push('Consider moving money into checking before then.');
    return {
      key: `lowbal:${low.starts}`,
      kind: 'lowbalance',
      title:
        low.balance < 0
          ? `Checking could go ${formatMoneyWholeAbs(low.balance)} negative around ${when}`
          : `Checking could drop to ${formatMoneyWholeAbs(low.balance)} around ${when}`,
      body: parts.join(' '),
      data: low,
      url: `#/insights?view=bills&month=${low.date.slice(0, 7)}`,
    };
  }

  async checkAlertsNow(today: string): Promise<{ created: number }> {
    const created = this.checkAlerts(today);
    await this.#pushService.sendAlerts(created);
    return { created: created.length };
  }

  // ---- Weekly digest -----------------------------------------------------------

  getWeeklyDigest(today: string, { recurring }: { recurring?: Recurring } = {}): WeeklyDigest {
    const from = weekStart(today);
    const to = addDays(from, 6);
    const month = today.slice(0, 7);
    // Money in without a category is more likely pay than a refund, so it doesn't lower what was
    // spent (the cash forecast leaves it out too).
    const expenseRows = (a: string, b: string) =>
      this.#transactionReport
        .getExpenseLinesBetween(a, b)
        .filter((t) => !(t.category === 'Uncategorized' && t.amount < 0));

    // Fixed bills (rent, subscriptions) are listed separately so they don't make
    // one week look expensive and the next cheap.
    const { bills } = recurring ?? this.#recurringService.getRecurring(today);
    const billTxnIds = new Set(bills.flatMap((b) => b.transaction_ids));
    const everyday = (rows: ExpenseLineWithCategory[]) => rows.filter((t) => !billTxnIds.has(t.transaction_id));

    const weekAll = expenseRows(from, to);
    const week = everyday(weekAll);
    const billsPaid = wholeTransactions(weekAll.filter((t) => billTxnIds.has(t.transaction_id)));
    const spent = week.reduce((s, t) => s + t.amount, 0);

    // Typical week: the median of the (up to) 8 weeks before this one, so a
    // rent week doesn't make every other week look cheap.
    const firstDate = this.#readonlyTransactionStore.getFirstTransactionDate();
    const weekTotals: number[] = [];
    for (let i = 1; i <= 8; i++) {
      const ws = addDays(from, -7 * i);
      if (!firstDate || addDays(ws, 6) < firstDate) break;
      weekTotals.push(everyday(expenseRows(ws, addDays(ws, 6))).reduce((s, t) => s + t.amount, 0));
    }
    const sorted = [...weekTotals].sort((a, b) => a - b);
    const typicalWeek = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;

    const byCat = new Map<string, number>();
    for (const t of week) byCat.set(t.category, (byCat.get(t.category) || 0) + t.amount);
    const topCategories = [...byCat.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([name, amount]) => ({ name, amount: round2(amount) }));

    // Month so far against budget, and categories spending faster than the month is passing.
    const summary = this.#budgetService.getMonthSummary(month);
    const dayOfMonth = Number(today.slice(8));
    const monthShare = dayOfMonth / daysInMonth(month);
    const monthTxns = this.#alertReport.getLineCategoriesBetween(`${month}-01`, `${month}-31`);
    const onlyBills = (catId: number) =>
      monthTxns.filter((t) => t.category_id === catId).every((t) => billTxnIds.has(t.transaction_id));
    const aheadOfPace = summary.categories
      .filter(
        (c) => c.kind === 'expense' && c.available > 0 && c.spent / c.available > monthShare + 0.15 && !onlyBills(c.id),
      )
      .map((c) => ({
        name: c.name,
        spent: c.spent,
        budget: c.available,
        percent: Math.round((c.spent / c.available) * 100),
      }));

    // Unusual: much bigger than you normally pay that merchant, or a big first-time charge.
    const history = wholeTransactions(everyday(expenseRows(addDays(from, -180), addDays(from, -1))));
    const typicalBy = new Map<string, number[]>();
    for (const t of history) {
      const k = merchantKey(t);
      let amounts = typicalBy.get(k);
      if (!amounts) {
        amounts = [];
        typicalBy.set(k, amounts);
      }
      amounts.push(t.amount);
    }
    const unusual: WeeklyDigest['unusual'] = [];
    for (const t of wholeTransactions(week)) {
      const past = typicalBy.get(merchantKey(t));
      const med = past ? [...past].sort((a, b) => a - b)[Math.floor(past.length / 2)] : null;
      if (med && t.amount > Math.max(50, med * 2)) {
        unusual.push({
          name: t.merchant_name || t.name,
          amount: t.amount,
          date: t.date,
          reason: `about ${Math.round(t.amount / med)}× your usual ${formatMoneyWholeAbs(med)}`,
        });
      } else if (!past && t.amount >= 100) {
        unusual.push({ name: t.merchant_name || t.name, amount: t.amount, date: t.date, reason: 'first time here' });
      }
    }

    const upcoming = bills
      .filter((b) => b.next_date > today && b.next_date <= addDays(today, 7))
      .map((b) => ({ name: b.name, amount: b.amount, date: b.next_date }));
    const priceIncreases = bills.flatMap((b) =>
      b.price_change && b.price_change.on >= addDays(from, -7) ? [{ name: b.name, ...b.price_change }] : [],
    );

    const stillOwed = this.#owedReport
      .getOpenOwedPartsOldestFirst()
      .filter((p) => daysBetween(p.date, today) > OWED_REMINDER_DAYS)
      .map((p) => ({ owed_by: p.owed_by, name: p.name, amount: p.remaining, date: p.date }));

    // Rollover categories' carried-in money is theirs to spend this month too.
    // Money in without a category isn't room in the budget here either.
    const monthSpent = summary.spent + summary.uncategorized_in;
    const left = summary.budgeted + summary.carried - monthSpent;
    const diff = spent - typicalWeek;
    // Nothing to compare with yet (a new install, or its first week): say only what was spent.
    const compare =
      typicalWeek <= 0
        ? ''
        : Math.abs(diff) >= typicalWeek * 0.1
          ? `, ${formatMoneyWholeAbs(diff)} ${diff > 0 ? 'more' : 'less'} than a typical week`
          : ', about a typical week';
    const budgetLeft =
      summary.budgeted > 0 || summary.carried !== 0
        ? ` ${left >= 0 ? `${formatMoneyWholeAbs(left)} left` : `${formatMoneyWholeAbs(left)} over`} in this month's budget.`
        : '';

    return {
      week: { from, to },
      spent: round2(spent),
      typical_week: round2(typicalWeek),
      compare,
      top_categories: topCategories,
      bills_paid: billsPaid.map((t) => ({ name: t.merchant_name || t.name, amount: t.amount, date: t.date })),
      month: {
        month,
        spent: round2(monthSpent),
        budgeted: summary.budgeted,
        left: round2(left),
        days_left: daysInMonth(month) - dayOfMonth,
      },
      ahead_of_pace: aheadOfPace,
      unusual,
      upcoming_bills: upcoming,
      price_increases: priceIncreases,
      still_owed: stillOwed,
      headline: `You spent ${formatMoneyWholeAbs(spent)} this week (not counting bills)${compare}.${budgetLeft}`,
    };
  }

  createDigestAlert(today: string): RaisedAlert[] {
    const digest = this.getWeeklyDigest(today);
    const extras: string[] = [];
    if (digest.unusual.length)
      extras.push(`${digest.unusual.length} unusual ${digest.unusual.length === 1 ? 'charge' : 'charges'}`);
    if (digest.upcoming_bills.length)
      extras.push(
        `${digest.upcoming_bills.length} ${digest.upcoming_bills.length === 1 ? 'bill' : 'bills'} due this week`,
      );
    return this.addAlerts([
      {
        key: `digest:${digest.week.from}`,
        kind: 'digest',
        title: 'Your week in money',
        body: digest.headline + (extras.length ? ` ${extras.join(', ')}.` : '') + getOwedSentence(digest.still_owed),
        data: digest,
        url: '#/insights',
      },
    ]);
  }
}
