// Projects the checking balance from today to the next paycheck: known bills
// on their expected dates, plus your usual day-to-day spending.
import { addDays, daysBetween } from './dates.js';
import { loadRecurring, occurrencesBetween } from './recurring.js';

const round2 = (n) => Math.round(n * 100) / 100;

// The checking accounts the forecast follows (or everyday cash accounts when
// none is labelled checking) and their combined spendable balance.
export function cashAccounts(db) {
  const depository = db.prepare("SELECT * FROM accounts WHERE type = 'depository'").all();
  let cash = depository.filter((a) => a.subtype === 'checking');
  if (cash.length === 0) cash = depository.filter((a) => a.subtype !== 'savings' && a.subtype !== 'cd');
  const balance = cash.reduce((s, a) => s + (a.balance_available ?? a.balance_current ?? 0), 0);
  return { accounts: cash, balance };
}

// Usual everyday spending per day: the last 90 days of spending that isn't a known bill.
export function everydaySpendPerDay(db, today, bills) {
  const billTxnIds = new Set(bills.flatMap((b) => b.transaction_ids));
  const recent = db
    .prepare(
      `
    SELECT t.transaction_id, t.amount FROM transaction_lines t JOIN categories c ON c.id = t.category_id
    WHERE c.kind = 'expense' AND t.date > ? AND t.date <= ?`,
    )
    .all(addDays(today, -90), today);
  const everyday = recent.filter((t) => !billTxnIds.has(t.transaction_id)).reduce((s, t) => s + t.amount, 0);
  const oldest = db.prepare('SELECT MIN(date) AS d FROM transactions').get().d;
  const spanDays = Math.min(90, Math.max(1, oldest ? daysBetween(oldest, today) : 90));
  return Math.max(0, everyday / spanDays);
}

export function cashForecast(db, today, { recurring } = {}) {
  const { accounts: cash, balance: startBalance } = cashAccounts(db);
  const { bills, income } = recurring ?? loadRecurring(db, today);

  // The next paycheck on or after today.
  let payday = null;
  for (const inc of income) {
    const date = occurrencesBetween(inc, today, addDays(today, 45))[0];
    if (date && (!payday || date < payday.date)) payday = { date, name: inc.name, amount: inc.amount };
  }
  const endDate = payday?.date ?? addDays(today, 14);

  const dailySpend = everydaySpendPerDay(db, today, bills);

  const events = [];
  for (const bill of bills) {
    // Bills due on payday are counted after the paycheck arrives.
    for (const date of occurrencesBetween(bill, today, endDate)) {
      if (date === endDate && payday) continue;
      events.push({ date, name: bill.name, amount: -bill.amount, type: 'bill' });
    }
  }
  if (payday) events.push({ date: payday.date, name: payday.name, amount: payday.amount, type: 'income' });
  events.sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount);

  const points = [];
  let balance = startBalance;
  let low = { date: today, balance };
  const days = daysBetween(today, endDate);
  for (let i = 0; i <= days; i++) {
    const date = addDays(today, i);
    if (i > 0) balance -= dailySpend;
    for (const e of events) if (e.date === date && e.type === 'bill') balance += e.amount;
    if (balance < low.balance) low = { date, balance };
    for (const e of events) if (e.date === date && e.type === 'income') balance += e.amount;
    points.push({ date, balance: round2(balance) });
  }

  return {
    today,
    accounts: cash.map((a) => a.name),
    start_balance: round2(startBalance),
    payday,
    end_date: endDate,
    daily_spend: round2(dailySpend),
    bills_total: round2(-events.filter((e) => e.type === 'bill').reduce((s, e) => s + e.amount, 0)),
    events: events.map((e) => ({ ...e, amount: round2(e.amount) })),
    points,
    low: { date: low.date, balance: round2(low.balance) },
    end_balance: round2(balance),
  };
}
