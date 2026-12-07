// Alerts (category near its limit, large charges, price increases), the
// weekly digest, and sending them as push notifications to the phone.
import { addDays, weekStart, daysInMonth, shortDate } from '../../utils/dates.ts';
import { monthSummary } from '../budget/budget.ts';
import { getBudgetSettings } from '../budget/settings.ts';
import { loadRecurring, merchantKey } from '../planning/recurring.ts';
import type { Recurring } from '../planning/recurring.ts';
import { wholeTransactions } from '../transactions/splits.ts';
import { projectBalance, findLowBalance } from '../planning/calendar.ts';
import { round2 } from '../../utils/money.ts';
import type { IPushClient, VapidKeys } from '../../clients/web-push/interfaces/push-client.ts';
import type { Data } from '../../db/index.ts';
import type { AlertCandidate } from '../../db/types/alert.ts';

const money = (n) => `$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const money0 = (n) => `$${Math.round(Math.abs(n)).toLocaleString('en-US')}`;

// Insert alerts we haven't raised before; returns only the new ones.
export function addAlerts(data: Data, candidates: AlertCandidate[]) {
  const created = [];
  for (const a of candidates) {
    const r = data.alerts.insertAlert({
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

export function checkAlerts(data: Data, today, { recurring }: { recurring?: Recurring } = {}) {
  const settings = getBudgetSettings(data);
  const month = today.slice(0, 7);
  const candidates: AlertCandidate[] = [];

  const rec = recurring ?? loadRecurring(data, today);
  const { bills } = rec;
  const billTxnIds = new Set(bills.flatMap((b) => b.transaction_ids));

  // Categories near or over their budget this month. Categories that only hold
  // a fixed bill so far (rent on the 1st) aren't worth an alert.
  const summary = monthSummary(data, month);
  const monthTxns = data.reports.alerts.getLineCategoriesBetween(`${month}-01`, `${month}-31`);
  const daysLeft = daysInMonth(month) - Number(today.slice(8));
  const threshold = settings.budgetAlertPercent / 100;
  for (const c of summary.categories) {
    if (c.kind !== 'expense' || c.budget <= 0) continue;
    const pct = c.spent / c.budget;
    const level = pct > 1.001 ? 'over' : pct >= threshold ? 'near' : null;
    if (!level) continue;
    if (monthTxns.filter((t) => t.category_id === c.id).every((t) => billTxnIds.has(t.transaction_id))) continue;
    candidates.push({
      key: `budget:${month}:${c.id}:${level}`,
      kind: 'budget',
      title: level === 'over' ? `${c.name} is over budget` : `${c.name} is at ${Math.round(pct * 100)}% of its budget`,
      body: `${money(c.spent)} of ${money0(c.budget)} spent, ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left this month.`,
      url: `#/activity?category_id=${c.id}&month=${month}`,
    });
  }

  // Large charges in the last 3 days (older ones were already seen, or came in with the first sync).
  const large = data.reports.alerts.getLargeChargesSince(settings.largeChargeAmount, addDays(today, -3));
  for (const t of large) {
    if (billTxnIds.has(t.transaction_id)) continue; // expected bills like rent
    candidates.push({
      key: `large:${t.transaction_id}`,
      kind: 'large',
      title: `Large charge: ${money(t.amount)}`,
      body: `${t.merchant_name || t.name}${t.category ? ` · ${t.category}` : ''}${t.pending ? ' · pending' : ''}`,
      url: `#/activity?month=${t.date.slice(0, 7)}`,
    });
  }

  // A subscription or bill that just went up.
  for (const b of bills) {
    if (!b.price_change || b.price_change.on < addDays(today, -7)) continue;
    candidates.push({
      key: `price:${b.key}:${b.price_change.on}`,
      kind: 'price',
      title: `${b.name} went up`,
      body: `${money(b.price_change.from)} → ${money(b.price_change.to)} (${b.cadence_label.toLowerCase()}).`,
      url: '#/insights',
    });
  }

  // Checking is projected to run low in the next two weeks. One alert per dip
  // (keyed by the day it starts), so it isn't repeated every day until then.
  const low = lowBalanceWarning(data, today, { recurring: rec }, settings);
  if (low) candidates.push(low);

  return addAlerts(data, candidates);
}

export const LOW_BALANCE_DAYS = 14;

export function lowBalanceWarning(
  data: Data,
  today,
  { recurring }: { recurring?: Recurring } = {},
  settings = getBudgetSettings(data),
): AlertCandidate | null {
  const projection = projectBalance(data, today, addDays(today, LOW_BALANCE_DAYS), { recurring });
  if (projection.accounts.length === 0) return null;
  const low = findLowBalance(projection, settings.lowBalanceAmount);
  if (!low) return null;
  const when = shortDate(low.date);
  const biggest = [...low.bills].sort((a, b) => b.amount - a.amount)[0];
  const parts = [];
  if (biggest) parts.push(`${biggest.name} (${money(biggest.amount)}) is due ${shortDate(biggest.date)}.`);
  if (low.payday) parts.push(`Next paycheck ${shortDate(low.payday.date)}.`);
  parts.push('Consider moving money into checking before then.');
  return {
    key: `lowbal:${low.starts}`,
    kind: 'lowbalance',
    title:
      low.balance < 0
        ? `Checking could go ${money0(low.balance)} negative around ${when}`
        : `Checking could drop to ${money0(low.balance)} around ${when}`,
    body: parts.join(' '),
    data: low,
    url: `#/insights?view=bills&month=${low.date.slice(0, 7)}`,
  };
}

// ---- Weekly digest -----------------------------------------------------------

export function weeklyDigest(data: Data, today, { recurring }: { recurring?: Recurring } = {}) {
  const from = weekStart(today);
  const to = addDays(from, 6);
  const month = today.slice(0, 7);
  const expenseRows = (a, b) => data.reports.alerts.getExpenseLinesBetween(a, b);

  // Fixed bills (rent, subscriptions) are listed separately so they don't make
  // one week look expensive and the next cheap.
  const { bills } = recurring ?? loadRecurring(data, today);
  const billTxnIds = new Set(bills.flatMap((b) => b.transaction_ids));
  const everyday = (rows) => rows.filter((t) => !billTxnIds.has(t.transaction_id));

  const weekAll = expenseRows(from, to);
  const week = everyday(weekAll);
  const billsPaid = wholeTransactions(weekAll.filter((t) => billTxnIds.has(t.transaction_id)));
  const spent = week.reduce((s, t) => s + t.amount, 0);

  // Typical week: the median of the (up to) 8 weeks before this one, so a
  // rent week doesn't make every other week look cheap.
  const firstDate = data.transactions.getFirstTransactionDate();
  const weekTotals = [];
  for (let i = 1; i <= 8; i++) {
    const ws = addDays(from, -7 * i);
    if (!firstDate || addDays(ws, 6) < firstDate) break;
    weekTotals.push(everyday(expenseRows(ws, addDays(ws, 6))).reduce((s, t) => s + t.amount, 0));
  }
  const sorted = [...weekTotals].sort((a, b) => a - b);
  const typicalWeek = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;

  const byCat = new Map();
  for (const t of week) byCat.set(t.category, (byCat.get(t.category) || 0) + t.amount);
  const topCategories = [...byCat.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, amount]) => ({ name, amount: round2(amount) }));

  // Month so far against budget, and categories spending faster than the month is passing.
  const summary = monthSummary(data, month);
  const dayOfMonth = Number(today.slice(8));
  const monthShare = dayOfMonth / daysInMonth(month);
  const monthTxns = data.reports.alerts.getLineCategoriesBetween(`${month}-01`, `${month}-31`);
  const onlyBills = (catId) =>
    monthTxns.filter((t) => t.category_id === catId).every((t) => billTxnIds.has(t.transaction_id));
  const aheadOfPace = summary.categories
    .filter((c) => c.kind === 'expense' && c.budget > 0 && c.spent / c.budget > monthShare + 0.15 && !onlyBills(c.id))
    .map((c) => ({ name: c.name, spent: c.spent, budget: c.budget, percent: Math.round((c.spent / c.budget) * 100) }));

  // Unusual: much bigger than you normally pay that merchant, or a big first-time charge.
  const history = wholeTransactions(everyday(expenseRows(addDays(from, -180), addDays(from, -1))));
  const typicalBy = new Map();
  for (const t of history) {
    const k = merchantKey(t);
    if (!typicalBy.has(k)) typicalBy.set(k, []);
    typicalBy.get(k).push(t.amount);
  }
  const unusual = [];
  for (const t of wholeTransactions(week)) {
    const past = typicalBy.get(merchantKey(t));
    const med = past ? [...past].sort((a, b) => a - b)[Math.floor(past.length / 2)] : null;
    if (med && t.amount > Math.max(50, med * 2)) {
      unusual.push({
        name: t.merchant_name || t.name,
        amount: t.amount,
        date: t.date,
        reason: `about ${Math.round(t.amount / med)}× your usual ${money0(med)}`,
      });
    } else if (!past && t.amount >= 100) {
      unusual.push({ name: t.merchant_name || t.name, amount: t.amount, date: t.date, reason: 'first time here' });
    }
  }

  const upcoming = bills
    .filter((b) => b.next_date > today && b.next_date <= addDays(today, 7))
    .map((b) => ({ name: b.name, amount: b.amount, date: b.next_date }));
  const priceIncreases = bills
    .filter((b) => b.price_change && b.price_change.on >= addDays(from, -7))
    .map((b) => ({ name: b.name, ...b.price_change }));

  const left = summary.budgeted - summary.spent;
  const diff = spent - typicalWeek;
  const compare =
    typicalWeek > 0 && Math.abs(diff) >= typicalWeek * 0.1
      ? `${money0(diff)} ${diff > 0 ? 'more' : 'less'} than a typical week`
      : 'about a typical week';

  return {
    week: { from, to },
    spent: round2(spent),
    typical_week: round2(typicalWeek),
    compare,
    top_categories: topCategories,
    bills_paid: billsPaid.map((t) => ({ name: t.merchant_name || t.name, amount: t.amount, date: t.date })),
    month: {
      month,
      spent: summary.spent,
      budgeted: summary.budgeted,
      left: round2(left),
      days_left: daysInMonth(month) - dayOfMonth,
    },
    ahead_of_pace: aheadOfPace,
    unusual,
    upcoming_bills: upcoming,
    price_increases: priceIncreases,
    headline: `You spent ${money0(spent)} this week (not counting bills), ${compare}. ${left >= 0 ? `${money0(left)} left` : `${money0(left)} over`} in this month's budget.`,
  };
}

export function createDigestAlert(data: Data, today) {
  const digest = weeklyDigest(data, today);
  const extras = [];
  if (digest.unusual.length)
    extras.push(`${digest.unusual.length} unusual ${digest.unusual.length === 1 ? 'charge' : 'charges'}`);
  if (digest.upcoming_bills.length)
    extras.push(
      `${digest.upcoming_bills.length} ${digest.upcoming_bills.length === 1 ? 'bill' : 'bills'} due this week`,
    );
  return addAlerts(data, [
    {
      key: `digest:${digest.week.from}`,
      kind: 'digest',
      title: 'Your week in money',
      body: digest.headline + (extras.length ? ` ${extras.join(', ')}.` : ''),
      data: digest,
      url: '#/insights',
    },
  ]);
}

// ---- Push --------------------------------------------------------------------

// Sends alerts to every subscribed phone through the push client, signed with `keys`.
export function createNotifier(data: Data, client: IPushClient | null, keys: VapidKeys) {
  return {
    async send(alerts) {
      if (!alerts.length || !client) return { sent: 0 };
      const subs = data.pushSubscriptions.getPushSubscriptions();
      let sent = 0;
      for (const sub of subs) {
        for (const a of alerts) {
          try {
            await client.send(
              JSON.parse(sub.subscription),
              JSON.stringify({
                title: a.title,
                body: a.body,
                url: a.url || '/',
                tag: a.kind === 'budget' ? a.key : undefined,
              }),
              keys,
            );
            sent++;
          } catch (err) {
            // The phone unsubscribed or the app was removed from the home screen.
            if (err.statusCode === 404 || err.statusCode === 410) {
              data.pushSubscriptions.deletePushSubscription(sub.endpoint);
              break;
            }
            console.error('Push failed:', err.statusCode || err.message);
          }
        }
      }
      return { sent };
    },
  };
}

// ---- The alerts inbox ------------------------------------------------------------

/** The newest alerts (at most 200) and how many are unread. */
export function listAlerts(data: Data, limit) {
  const rows = data.alerts
    .getAlertsNewestFirst(Math.min(Number(limit) || 50, 200))
    .map((a) => ({ ...a, data: a.data ? JSON.parse(a.data) : null, read: Boolean(a.read) }));
  return { unread: data.alerts.getUnreadAlertCount(), alerts: rows };
}

export function markAlertsRead(data: Data) {
  data.alerts.markAllAlertsRead();
}

/** Re-checks alerts now (they also run after every sync) and sends the new ones. */
export async function checkAlertsNow(data: Data, today, notifier: { send(alerts): Promise<unknown> } | null) {
  const created = checkAlerts(data, today);
  await notifier?.send(created);
  return { created: created.length };
}

/** A notification to check that push works on this phone. */
export async function sendTestNotification(notifier: { send(alerts): Promise<unknown> } | null) {
  const result = await notifier?.send([
    { kind: 'test', title: 'Notifications are on', body: "You'll hear from Budget here.", url: '#/insights' },
  ]);
  return result ?? { sent: 0 };
}
