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
import { addMonths } from './dates.js';
import { transaction } from './db.js';
import { matchRule } from './categories.js';
import { badRequest, notFound } from './errors.js';

const round2 = (n) => Math.round(n * 100) / 100;
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const monthOf = (date) => date.slice(0, 7);
const monthsBetween = (fromMonth, toMonth) => {
  const [y1, m1] = fromMonth.split('-').map(Number);
  const [y2, m2] = toMonth.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
};

export const REPEAT_CHOICES = [0, 1, 3, 6, 12, 24];

/** The due date on or after `asOf`, for a fund that repeats. One-time funds keep theirs. */
export function nextDueDate(fund, asOf) {
  if (!fund.due_date) return null;
  if (!fund.repeat_months || fund.due_date >= asOf) return fund.due_date;
  // Step from the first due date so the day of month never drifts (Jan 31 > Feb 28 > Mar 31).
  for (let k = 1; k < 1200; k++) {
    const d = addMonths(fund.due_date, k * fund.repeat_months);
    if (d >= asOf) return d;
  }
  return fund.due_date;
}

/** "Car › Registration" for every fund and group, by id. */
export function fundLabels(db) {
  const rows = db.prepare('SELECT id, parent_id, name, emoji FROM funds').all();
  const byId = new Map(rows.map((f) => [f.id, f]));
  const out = new Map();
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
export function checkFundId(db, id) {
  if (id === null || id === undefined || id === '') return null;
  const n = Number(id);
  if (!db.prepare('SELECT 1 FROM funds WHERE id = ?').get(n)) throw badRequest('Unknown fund');
  return n;
}

function cleanFund(db, body, existing = {}) {
  const has = (k) => body && Object.prototype.hasOwnProperty.call(body, k);
  const pick = (k) => (has(k) ? body[k] : existing[k]);
  const money = (v, what) => {
    if (v === '' || v == null) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw badRequest(`${what} must be 0 or more`);
    return round2(n);
  };
  const name = String(pick('name') ?? '')
    .trim()
    .slice(0, 60);
  if (!name) throw badRequest('Give the fund a name');
  const due = pick('due_date') || null;
  if (due !== null && !isDate(due)) throw badRequest('Due date must look like YYYY-MM-DD');
  const repeat = Number(pick('repeat_months') ?? 0);
  if (!REPEAT_CHOICES.includes(repeat)) throw badRequest('Repeat must be once, monthly, every 3, 6, 12 or 24 months');
  let parentId = pick('parent_id') ?? null;
  if (parentId !== null && parentId !== '') {
    parentId = Number(parentId);
    const parent = db.prepare('SELECT id, parent_id FROM funds WHERE id = ?').get(parentId);
    if (!parent) throw badRequest('Unknown fund');
    if (parent.parent_id) throw badRequest('Groups can’t have groups of their own');
    if (existing.id && parentId === existing.id) throw badRequest('A fund can’t be its own group');
    if (existing.id && db.prepare('SELECT 1 FROM funds WHERE parent_id = ?').get(existing.id)) {
      throw badRequest('This fund has groups, so it can’t become a group itself');
    }
  } else parentId = null;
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

export function createFund(db, body) {
  const f = cleanFund(db, body);
  const r = db
    .prepare(
      `INSERT INTO funds (name, emoji, parent_id, target_amount, due_date, repeat_months, monthly_amount, starting_balance)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      f.name,
      f.emoji,
      f.parent_id,
      f.target_amount,
      f.due_date,
      f.repeat_months,
      f.monthly_amount,
      f.starting_balance,
    );
  return Number(r.lastInsertRowid);
}

export function updateFund(db, id, body) {
  const existing = db.prepare('SELECT * FROM funds WHERE id = ?').get(Number(id));
  if (!existing) throw notFound();
  const f = cleanFund(db, body, existing);
  db.prepare(
    `UPDATE funds SET name = ?, emoji = ?, parent_id = ?, target_amount = ?, due_date = ?, repeat_months = ?,
    monthly_amount = ?, starting_balance = ? WHERE id = ?`,
  ).run(
    f.name,
    f.emoji,
    f.parent_id,
    f.target_amount,
    f.due_date,
    f.repeat_months,
    f.monthly_amount,
    f.starting_balance,
    existing.id,
  );
  return existing.id;
}

/** Delete a fund and its groups. Transactions that drew from them go back to no fund (rules may pick them up again). */
export function deleteFund(db, id) {
  const fund = db.prepare('SELECT id FROM funds WHERE id = ?').get(Number(id));
  if (!fund) throw notFound();
  const ids = [
    fund.id,
    ...db
      .prepare('SELECT id FROM funds WHERE parent_id = ?')
      .all(fund.id)
      .map((g) => g.id),
  ];
  transaction(db, () => {
    const list = JSON.stringify(ids);
    db.prepare('UPDATE transactions SET fund_source = NULL WHERE fund_id IN (SELECT value FROM json_each(?))').run(
      list,
    );
    // fund_id on transactions, splits and rules is cleared by the foreign key.
    db.prepare('DELETE FROM funds WHERE id IN (SELECT value FROM json_each(?))').run(list);
    assignFunds(db);
  });
  return ids;
}

/** Put money in (positive) or take it out (negative) by hand. */
export function addContribution(db, fundId, { amount, note, date }, today) {
  checkFundId(db, fundId);
  const n = round2(Number(amount));
  if (!Number.isFinite(n) || n === 0) throw badRequest('Enter an amount');
  if (date && !isDate(date)) throw badRequest('Date must look like YYYY-MM-DD');
  const r = db
    .prepare('INSERT INTO fund_contributions (fund_id, date, amount, note) VALUES (?, ?, ?, ?)')
    .run(Number(fundId), date || today, n, note ? String(note).trim().slice(0, 120) || null : null);
  return Number(r.lastInsertRowid);
}

export function deleteContribution(db, id) {
  const c = db.prepare('SELECT * FROM fund_contributions WHERE id = ?').get(Number(id));
  if (!c) throw notFound();
  if (c.allocation_id) throw badRequest('This came from a month-end plan. Undo that month in Month end instead.');
  db.prepare('DELETE FROM fund_contributions WHERE id = ?').run(c.id);
}

// ---- Assigning spending to funds ---------------------------------------------

/**
 * Let auto-rules choose the fund for every transaction you haven't set by
 * hand: the newest matching rule that names a fund wins. Split transactions
 * use each part's own fund instead.
 */
export function assignFunds(db) {
  const rules = db.prepare('SELECT * FROM rules WHERE fund_id IS NOT NULL ORDER BY id DESC').all();
  const txns = db
    .prepare(
      `SELECT transaction_id, date, amount, name, merchant_name, fund_id, fund_source
    FROM transactions WHERE fund_source IS NULL OR fund_source = 'rule'`,
    )
    .all();
  const update = db.prepare('UPDATE transactions SET fund_id = ?, fund_source = ? WHERE transaction_id = ?');
  let changed = 0;
  for (const t of txns) {
    const rule = rules.length ? matchRule(rules, t) : null;
    const fundId = rule?.fund_id ?? null;
    const source = rule ? 'rule' : null;
    if (fundId !== t.fund_id || source !== t.fund_source) {
      update.run(fundId, source, t.transaction_id);
      changed++;
    }
  }
  return changed;
}

/**
 * Choose a transaction's fund by hand. fundId null = "not from a fund" (rules
 * leave it alone); 'auto' = let the rules decide again.
 */
export function setTransactionFund(db, transactionId, fundId) {
  const txn = db.prepare('SELECT transaction_id FROM transactions WHERE transaction_id = ?').get(transactionId);
  if (!txn) throw notFound();
  if (fundId === 'auto') {
    db.prepare('UPDATE transactions SET fund_id = NULL, fund_source = NULL WHERE transaction_id = ?').run(
      transactionId,
    );
    assignFunds(db);
  } else {
    db.prepare("UPDATE transactions SET fund_id = ?, fund_source = 'user' WHERE transaction_id = ?").run(
      checkFundId(db, fundId),
      transactionId,
    );
  }
  return db.prepare('SELECT fund_id, fund_source FROM transactions WHERE transaction_id = ?').get(transactionId);
}

/** A pending charge posts under a new id: keep the fund you picked for it. */
export function carryFundsToPosted(db, added = []) {
  const get = db.prepare(
    "SELECT fund_id, fund_source FROM transactions WHERE transaction_id = ? AND fund_source = 'user'",
  );
  const set = db.prepare(
    "UPDATE transactions SET fund_id = ?, fund_source = ? WHERE transaction_id = ? AND fund_source IS NOT 'user'",
  );
  for (const t of added) {
    if (!t.pending_transaction_id || t.pending_transaction_id === t.transaction_id) continue;
    const old = get.get(t.pending_transaction_id);
    if (old) set.run(old.fund_id, old.fund_source, t.transaction_id);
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
export function fundPlan(db, today) {
  const month = monthOf(today);
  const monthStart = `${month}-01`;
  const rows = db.prepare('SELECT * FROM funds ORDER BY parent_id IS NOT NULL, sort_order, name').all();
  const put = new Map(
    db
      .prepare(
        `SELECT fund_id, SUM(amount) AS total,
      SUM(CASE WHEN date >= ? THEN amount ELSE 0 END) AS this_month
    FROM fund_contributions GROUP BY fund_id`,
      )
      .all(monthStart)
      .map((r) => [r.fund_id, r]),
  );
  const spent = new Map(
    db
      .prepare(
        `SELECT fund_id, SUM(amount) AS total, COUNT(*) AS n,
      SUM(CASE WHEN date >= ? THEN amount ELSE 0 END) AS this_month
    FROM transaction_lines WHERE fund_id IS NOT NULL GROUP BY fund_id`,
      )
      .all(monthStart)
      .map((r) => [r.fund_id, r]),
  );

  const plan = (f) => {
    const contributed = put.get(f.id)?.total ?? 0;
    const contributedThisMonth = put.get(f.id)?.this_month ?? 0;
    const spentTotal = spent.get(f.id)?.total ?? 0;
    const balance = round2(f.starting_balance + contributed - spentTotal);
    const startOfMonth = balance - contributedThisMonth;
    const nextDue = nextDueDate(f, today);
    const pastDue = Boolean(nextDue && nextDue < today); // one-time and the date has gone by
    const target = f.target_amount ?? 0;
    const need = Math.max(0, round2(target - balance));
    let monthsLeft = null;
    let monthly = 0;
    if (f.monthly_amount != null) {
      monthly = f.monthly_amount;
      // Stop once a target is reached.
      if (target > 0 && startOfMonth >= target) monthly = 0;
    } else if (target > 0 && nextDue && !pastDue) {
      // Save in the months before the due month (at least one).
      monthsLeft = Math.max(1, monthsBetween(month, monthOf(nextDue)));
      monthly = Math.max(0, Math.ceil((target - startOfMonth) / monthsLeft));
    } else if (target > 0 && pastDue) {
      monthly = Math.max(0, Math.ceil(target - startOfMonth));
    }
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
    const sum = (k) => round2(f[k] + groups.reduce((s, g) => s + (g[k] ?? 0), 0));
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
      balance: round2(top.reduce((s, f) => s + f.total.balance, 0)),
      monthly: round2(all.reduce((s, f) => s + f.monthly, 0)),
      still_this_month: round2(all.reduce((s, f) => s + f.still_this_month, 0)),
      spent_this_month: round2(all.reduce((s, f) => s + f.spent_this_month, 0)),
    },
  };
}

/** Every fund and group as one flat list, each with its full label, for pickers and month end. */
export function flatFunds(plan) {
  const out = [];
  for (const f of plan.funds) {
    out.push({ ...f, label: f.name });
    for (const g of f.groups) out.push({ ...g, label: `${f.name} › ${g.name}`, emoji: f.emoji });
  }
  return out;
}

/** What went in and out of a fund (and its groups), newest first. */
export function fundActivity(db, id, limit = 100) {
  const fund = db.prepare('SELECT id FROM funds WHERE id = ?').get(Number(id));
  if (!fund) throw notFound();
  const ids = JSON.stringify([
    fund.id,
    ...db
      .prepare('SELECT id FROM funds WHERE parent_id = ?')
      .all(fund.id)
      .map((g) => g.id),
  ]);
  const labels = fundLabels(db);
  const contributions = db
    .prepare(
      `SELECT id, fund_id, date, amount, note, allocation_id FROM fund_contributions
    WHERE fund_id IN (SELECT value FROM json_each(?)) ORDER BY date DESC, id DESC LIMIT ?`,
    )
    .all(ids, limit)
    .map((c) => ({
      kind: c.allocation_id ? 'month_end' : 'manual',
      id: c.id,
      fund_id: c.fund_id,
      fund: labels.get(c.fund_id)?.label,
      date: c.date,
      amount: c.amount,
      note: c.note,
    }));
  const spending = db
    .prepare(
      `SELECT l.transaction_id, l.split_id, l.fund_id, l.date, l.amount, l.split_note,
      COALESCE(l.merchant_name, l.name) AS name, l.pending, c.name AS category
    FROM transaction_lines l LEFT JOIN categories c ON c.id = l.category_id
    WHERE l.fund_id IN (SELECT value FROM json_each(?)) ORDER BY l.date DESC LIMIT ?`,
    )
    .all(ids, limit)
    .map((t) => ({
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

/** Spending assigned to funds, per category, in a date range (it doesn't count against the budget). */
export function fundSpendingByCategory(db, from, to) {
  return new Map(
    db
      .prepare(
        `SELECT category_id, SUM(amount) AS amount FROM transaction_lines
    WHERE fund_id IS NOT NULL AND date BETWEEN ? AND ? GROUP BY category_id`,
      )
      .all(from, to)
      .map((r) => [r.category_id, r.amount]),
  );
}

/** Fund due dates between two days, for the bill calendar. */
export function fundDueDates(db, from, to, today) {
  const plan = flatFunds(fundPlan(db, today));
  const out = [];
  for (const f of plan) {
    if (!f.due_date || !(f.target_amount > 0)) continue;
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
