// Monthly budget summaries and the "where should my leftover money go" suggestions.
import { transaction } from './db.js';
import { listDebts, focusDebt } from './debt.js';
import { plannedMortgageExtras } from './payoff.js';
import { fundPlan, flatFunds, fundSpendingByCategory } from './funds.js';
import { HttpError, badRequest } from './errors.js';

export function monthBounds(month) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw badRequest('month must look like YYYY-MM');
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function currentMonth(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

const round = (n) => Math.round(n * 100) / 100;
const money0 = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const niceDate = (d) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

export const SETTING_DEFAULTS = {
  emergencyFundMonths: 3,
  investShare: 0.5, // share of the final remainder suggested for investing
  emergencyFundShare: 0.5, // max share of leftover for the emergency fund
  budgetAlertPercent: 90, // alert when a category reaches this % of its budget
  largeChargeAmount: 200, // alert on any single charge this big or bigger
  lowBalanceAmount: 100, // warn when checking is projected to drop below this
  digestEnabled: true, // weekly Sunday digest
  digestHour: 18, // hour of day (owner's time zone) the digest goes out
  reportEnabled: true, // monthly report on the 1st
  reportHour: 9, // hour of day on the 1st the monthly report goes out
  debtStrategy: 'avalanche', // 'avalanche' (highest rate first) or 'snowball' (smallest balance first)
  debtExtra: 0, // extra per month on top of minimums, for the payoff plan
  debtShare: 0.5, // max share of leftover (after the emergency fund) suggested for debt
  debtMinRate: 5, // month end only suggests extra payments on debts at or above this APR (%)
};

const SETTING_CHOICES = { debtStrategy: ['avalanche', 'snowball'] };

export function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const s = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));
  return Object.fromEntries(Object.entries(SETTING_DEFAULTS).map(([k, v]) => [k, s[k] ?? v]));
}

export function saveSettings(db, values) {
  const stmt = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  for (const [key, def] of Object.entries(SETTING_DEFAULTS)) {
    if (values[key] === undefined) continue;
    if (typeof def === 'string') {
      if (SETTING_CHOICES[key]?.includes(values[key])) stmt.run(key, JSON.stringify(values[key]));
      continue;
    }
    const value = typeof def === 'boolean' ? Boolean(values[key]) : Number(values[key]);
    if (typeof value === 'number' && !Number.isFinite(value)) continue;
    stmt.run(key, JSON.stringify(value));
  }
  return getSettings(db);
}

// Budget, spending and what's left for every category in one month.
// Spending paid from a sinking fund doesn't count against the budget (the
// fund was saved up for it); it shows as from_funds instead.
export function monthSummary(db, month) {
  const { from, to } = monthBounds(month);
  const categories = db
    .prepare(
      `
    SELECT c.id, c.name, c.kind, c.sort_order,
      COALESCE(mb.amount, c.monthly_budget) AS budget,
      COALESCE((SELECT SUM(t.amount) FROM transaction_lines t
        WHERE t.category_id = c.id AND t.date BETWEEN ? AND ?), 0) AS net
    FROM categories c
    LEFT JOIN month_budgets mb ON mb.category_id = c.id AND mb.month = ?
    ORDER BY c.sort_order, c.name`,
    )
    .all(from, to, month);

  const fromFundsByCat = fundSpendingByCategory(db, from, to);
  let income = 0,
    spent = 0,
    budgeted = 0,
    fromFunds = 0;
  const rows = categories.map((c) => {
    const funded = c.kind === 'expense' ? (fromFundsByCat.get(c.id) ?? 0) : 0;
    // Plaid amounts are positive for money out, so income comes in negative.
    const amount = c.kind === 'income' ? -c.net : c.net - funded;
    if (c.kind === 'income') income += amount;
    if (c.kind === 'expense') {
      spent += amount;
      budgeted += c.budget;
      fromFunds += funded;
    }
    return {
      id: c.id,
      name: c.name,
      kind: c.kind,
      budget: round(c.budget),
      spent: round(amount),
      remaining: round(c.budget - amount),
      ...(funded ? { from_funds: round(funded) } : {}),
    };
  });
  return {
    month,
    from,
    to,
    income: round(income),
    spent: round(spent),
    budgeted: round(budgeted),
    from_funds: round(fromFunds),
    leftover: round(income - spent),
    categories: rows,
  };
}

// Average monthly spending over the `months` complete months before `month`.
function averageSpending(db, month, months) {
  const totals = [];
  for (let i = 1; i <= months; i++) {
    const s = monthSummary(db, shiftMonth(month, -i));
    if (s.spent > 0 || s.income > 0) totals.push(s.spent);
  }
  return totals.length ? totals.reduce((a, b) => a + b, 0) / totals.length : 0;
}

function monthsUntil(month, date) {
  const [y1, m1] = month.split('-').map(Number);
  const [y2, m2] = date.split('-').map(Number);
  return Math.max(1, (y2 - y1) * 12 + (m2 - m1));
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
export function suggestAllocations(db, month, { today } = {}) {
  const summary = monthSummary(db, month);
  const settings = getSettings(db);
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
        amount: round(-summary.leftover),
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
  for (const f of fundSuggestions(db, month, today)) {
    const amount = take(f.amount);
    if (amount > 0) suggestions.push({ ...f, amount });
  }

  // 1. Categories over budget in at least 2 of the last 3 months (this one included).
  const history = [0, -1, -2].map((d) => monthSummary(db, shiftMonth(month, d)));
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
  const ef = db.prepare('SELECT * FROM goals WHERE is_emergency_fund = 1').get();
  if (ef) {
    const avgSpend = averageSpending(db, month, 3) || summary.spent;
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
  const planned = plannedMortgageExtras(db, month);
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
  const debts = listDebts(db).filter(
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
  const goals = db
    .prepare(
      `
    SELECT * FROM goals WHERE is_emergency_fund = 0 AND target_amount > saved_amount
    ORDER BY target_date IS NULL, target_date`,
    )
    .all();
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

  const applied = db.prepare('SELECT * FROM allocations WHERE month = ? ORDER BY id').all(month);
  return { summary, settings, leftover: summary.leftover, suggestions, applied };
}

// Each fund's set-aside for the month after `month` (the leftover of a
// finished month goes toward what's coming next), less anything already put in.
export function fundSuggestions(db, month, today = new Date().toISOString().slice(0, 10)) {
  const planMonth = shiftMonth(month, 1);
  const asOf = `${planMonth}-01` > today ? `${planMonth}-01` : today;
  const plan = flatFunds(fundPlan(db, asOf));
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
export function applyAllocations(db, month, allocations) {
  monthBounds(month);
  const valid = ['goal', 'raise_budget', 'debt', 'invest', 'savings', 'fund'];
  for (const a of allocations) {
    if (!valid.includes(a.type)) throw badRequest(`Unknown allocation type ${a.type}`);
    if (!(Number(a.amount) > 0)) throw badRequest('Each amount must be more than 0');
    if (a.type === 'fund' && !db.prepare('SELECT 1 FROM funds WHERE id = ?').get(Number(a.target_id))) {
      throw badRequest('That sinking fund no longer exists');
    }
  }
  if (db.prepare('SELECT COUNT(*) AS n FROM allocations WHERE month = ?').get(month).n > 0) {
    throw new HttpError(409, `Leftover for ${month} was already applied`);
  }
  const next = shiftMonth(month, 1);
  transaction(db, () => {
    const rec = db.prepare('INSERT INTO allocations (month, type, target_id, label, amount) VALUES (?, ?, ?, ?, ?)');
    for (const a of allocations) {
      const amount = Number(a.amount);
      const r = rec.run(month, a.type, a.target_id ?? null, a.label || a.type, amount);
      if (a.type === 'fund') {
        // Lands on the 1st of the next month: it's that month's set-aside.
        db.prepare(
          'INSERT INTO fund_contributions (fund_id, date, amount, note, allocation_id) VALUES (?, ?, ?, ?, ?)',
        ).run(Number(a.target_id), `${next}-01`, amount, `From ${month} leftover`, Number(r.lastInsertRowid));
      } else if (a.type === 'goal') {
        db.prepare('UPDATE goals SET saved_amount = saved_amount + ? WHERE id = ?').run(amount, a.target_id);
      } else if (a.type === 'raise_budget') {
        const cat = db.prepare('SELECT monthly_budget FROM categories WHERE id = ?').get(a.target_id);
        const existing = db
          .prepare('SELECT amount FROM month_budgets WHERE month = ? AND category_id = ?')
          .get(next, a.target_id);
        const base = existing ? existing.amount : cat.monthly_budget;
        db.prepare(
          `INSERT INTO month_budgets (month, category_id, amount) VALUES (?, ?, ?)
          ON CONFLICT(month, category_id) DO UPDATE SET amount = excluded.amount`,
        ).run(next, a.target_id, base + amount);
      }
    }
  });
  return db.prepare('SELECT * FROM allocations WHERE month = ? ORDER BY id').all(month);
}

// Undo a month's applied leftover (e.g. you changed your mind).
export function undoAllocations(db, month) {
  const next = shiftMonth(month, 1);
  transaction(db, () => {
    for (const a of db.prepare('SELECT * FROM allocations WHERE month = ?').all(month)) {
      if (a.type === 'goal') {
        db.prepare('UPDATE goals SET saved_amount = saved_amount - ? WHERE id = ?').run(a.amount, a.target_id);
      } else if (a.type === 'raise_budget') {
        db.prepare('UPDATE month_budgets SET amount = amount - ? WHERE month = ? AND category_id = ?').run(
          a.amount,
          next,
          a.target_id,
        );
      }
    }
    db.prepare(
      'DELETE FROM fund_contributions WHERE allocation_id IN (SELECT id FROM allocations WHERE month = ?)',
    ).run(month);
    db.prepare('DELETE FROM allocations WHERE month = ?').run(month);
  });
}
