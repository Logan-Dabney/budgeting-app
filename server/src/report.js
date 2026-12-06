// The monthly report: one look back at a finished month. Spending against the
// budget, income, how net worth and investments moved, what changed from the
// month before, and where the leftover could go (from month end).
import { monthSummary, suggestAllocations, getSettings } from './budget.js';
import { spendingTrends } from './trends.js';
import { loadRecurring } from './recurring.js';
import { homeSummary } from './homevalue.js';
import { wholeTransactions } from './splits.js';
import { shiftMonth, monthBounds } from './dates.js';
import { round2 } from './money.js';

const money0 = (n) => `$${Math.round(Math.abs(n)).toLocaleString('en-US')}`;
const DIVIDENDS = "('dividend', 'qualified dividend', 'non-qualified dividend', 'interest')";

export const monthName = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
};

// Net worth at the start and end of the month, from the daily snapshots. The
// start is the last snapshot before the 1st (or the first one in the month,
// for the first month of history); the end is the last one in the month.
function netWorthChange(db, from, to) {
  const before =
    db.prepare('SELECT * FROM net_worth_snapshots WHERE date < ? ORDER BY date DESC LIMIT 1').get(from) ??
    db.prepare('SELECT * FROM net_worth_snapshots WHERE date BETWEEN ? AND ? ORDER BY date LIMIT 1').get(from, to);
  const after = db.prepare('SELECT * FROM net_worth_snapshots WHERE date <= ? ORDER BY date DESC LIMIT 1').get(to);
  if (!before || !after || after.date <= before.date) return null;
  const pick = (s) => ({
    date: s.date,
    net_worth: s.net_worth,
    cash: s.cash,
    investments: s.investments,
    other_assets: s.other_assets,
    liabilities: s.liabilities,
  });
  const start = pick(before);
  const end = pick(after);
  const delta = (k) => round2(end[k] - start[k]);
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

function investmentMonth(db, from, to, nw) {
  const sum = (sql) => round2(db.prepare(sql).get(from, to).n ?? 0);
  // Plaid: money into the account is negative.
  const dividends = sum(
    `SELECT -SUM(amount) AS n FROM investment_transactions WHERE subtype IN ${DIVIDENDS} AND date BETWEEN ? AND ?`,
  );
  const deposits = sum(`SELECT -SUM(amount) AS n FROM investment_transactions
    WHERE type = 'cash' AND subtype IN ('deposit', 'contribution') AND date BETWEEN ? AND ?`);
  const withdrawals = sum(`SELECT SUM(amount) AS n FROM investment_transactions
    WHERE type = 'cash' AND subtype IN ('withdrawal', 'distribution') AND date BETWEEN ? AND ?`);
  const hasAccounts = db.prepare("SELECT 1 FROM accounts WHERE type IN ('investment', 'brokerage') LIMIT 1").get();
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

export function monthlyReport(db, month) {
  const { from, to } = monthBounds(month);
  const prev = shiftMonth(month, -1);
  const summary = monthSummary(db, month);
  const before = monthSummary(db, prev);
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
  const { bills } = loadRecurring(db, to);
  const billTxnIds = new Set(bills.flatMap((b) => b.transaction_ids));
  const expenses = db
    .prepare(
      `
    SELECT t.transaction_id, t.split_id, t.date, t.name, t.merchant_name, t.amount, c.name AS category
    FROM transaction_lines t JOIN categories c ON c.id = t.category_id
    WHERE c.kind = 'expense' AND t.date BETWEEN ? AND ?`,
    )
    .all(from, to);
  const billsTotal = round2(expenses.filter((t) => billTxnIds.has(t.transaction_id)).reduce((s, t) => s + t.amount, 0));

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
      text: `${c.name} went over budget by ${money0(c.spent - c.budget)} (${money0(c.spent)} of ${money0(c.budget)}).`,
    });
  }
  const trends = spendingTrends(db, `${shiftMonth(month, 1)}-01`);
  for (const t of trends.callouts.filter((x) => x.period === 'last_month').slice(0, 4)) {
    notable.push({ kind: t.direction, category_id: t.category_id, text: t.text });
  }
  for (const b of bills.filter((x) => x.price_change && x.price_change.on >= from && x.price_change.on <= to)) {
    notable.push({
      kind: 'price',
      text: `${b.name} went up from $${b.price_change.from.toFixed(2)} to $${b.price_change.to.toFixed(2)}.`,
    });
  }

  const nw = netWorthChange(db, from, to);
  const investments = investmentMonth(db, from, to, nw);
  const homes = homeSummary(db);
  const home = homes.homes.length ? { value: homes.total_value, equity: homes.total_equity, as_of: 'today' } : null;

  const plan = suggestAllocations(db, month);
  const leftover = {
    amount: plan.leftover,
    suggestions: plan.suggestions,
    applied: plan.applied ?? [],
    shortfall: plan.shortfall ?? null,
  };

  const spentDiff = round2(summary.spent - before.spent);
  const parts = [`You brought in ${money0(summary.income)} and spent ${money0(summary.spent)}`];
  parts[0] +=
    summary.leftover >= 0
      ? `, keeping ${money0(summary.leftover)}${savedPct != null ? ` (${savedPct}%)` : ''}.`
      : `, ${money0(summary.leftover)} more than you earned.`;
  if (nw && Math.abs(nw.change) >= 1) parts.push(`Net worth ${nw.change >= 0 ? 'rose' : 'fell'} ${money0(nw.change)}.`);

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
export function createMonthlyReportAlert(db, month) {
  const report = monthlyReport(db, month);
  if (!report.has_data) return [];
  const extras = [];
  if (report.over_budget)
    extras.push(`${report.over_budget} ${report.over_budget === 1 ? 'category' : 'categories'} over budget`);
  if (report.leftover.suggestions.length && !report.leftover.applied.length)
    extras.push(`ideas for your ${money0(report.leftover.amount)} leftover inside`);
  const ins = db.prepare('INSERT OR IGNORE INTO alerts (key, kind, title, body, data, url) VALUES (?, ?, ?, ?, ?, ?)');
  const alert = {
    key: `report:${month}`,
    kind: 'report',
    title: `Your ${report.label} report`,
    body: report.headline + (extras.length ? ` ${extras.join(', ').replace(/^./, (c) => c.toUpperCase())}.` : ''),
    url: `#/report?month=${month}`,
  };
  const r = ins.run(
    alert.key,
    alert.kind,
    alert.title,
    alert.body,
    JSON.stringify({ month, totals: report.totals, net_worth_change: report.net_worth?.change ?? null }),
    alert.url,
  );
  return r.changes ? [{ id: Number(r.lastInsertRowid), ...alert }] : [];
}

// On the first days of a month, after the report hour: last month's report.
// Days 2 and 3 catch a server that was off on the 1st; the key stops repeats.
export function reportDue(db, parts) {
  const settings = getSettings(db);
  const day = Number(parts.date.slice(8));
  if (!settings.reportEnabled || day > 3 || (day === 1 && parts.hour < settings.reportHour)) return null;
  const month = shiftMonth(parts.date.slice(0, 7), -1);
  // Only once: don't re-create it if it was turned off and back on.
  if (db.prepare('SELECT 1 FROM alerts WHERE key = ?').get(`report:${month}`)) return null;
  return month;
}
