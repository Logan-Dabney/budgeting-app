// Mortgage payoff planner. Takes a mortgage's balance, rate and monthly
// principal and interest, and works out the payoff date and total interest:
// on the regular schedule, and with extra payments on top (every month, once
// a year, or one-time lump sums). Extra payments go straight to principal.
//
// The plan you save also feeds month end: its extra monthly payment (and the
// annual or one-time ones when they come due) shows up as a suggestion.
import { mortgageSummary } from './mortgage.js';
import { getSettings, monthSummary, shiftMonth } from './budget.js';
import { badRequest } from './errors.js';

const round2 = (n) => Math.round(n * 100) / 100;
const MAX_MONTHS = 720;
const MAX_ONE_TIME = 12;

const monthNumber = (month) => Number(month.slice(5, 7));

/**
 * Pay a loan down month by month. The first payment is the month after
 * `startMonth`. Returns null when there's nothing to plan.
 */
export function amortize({
  balance,
  rate,
  payment,
  startMonth,
  extraMonthly = 0,
  extraAnnual = 0,
  annualMonth = 12,
  oneTime = [],
}) {
  if (!(balance > 0) || !(payment > 0)) return null;
  const r = (rate ?? 0) / 1200;
  const lumps = new Map();
  for (const o of oneTime) lumps.set(o.month, (lumps.get(o.month) ?? 0) + o.amount);

  let bal = balance;
  let totalInterest = 0;
  let totalExtra = 0;
  let month = startMonth;
  let year = null;
  const years = [];
  const schedule = [{ month: startMonth, balance: round2(bal) }];

  for (let i = 1; i <= MAX_MONTHS && bal > 0.005; i++) {
    month = shiftMonth(startMonth, i);
    const interest = bal * r;
    const extra = extraMonthly + (monthNumber(month) === annualMonth ? extraAnnual : 0) + (lumps.get(month) ?? 0);
    const due = bal + interest;
    const paid = Math.min(due, payment + extra);
    // Payments that don't cover the interest never finish.
    if (paid <= interest + 0.005) {
      return {
        months: null,
        payoff_month: null,
        never: true,
        total_interest: null,
        total_extra: null,
        schedule,
        years,
      };
    }
    let principal = paid - interest;
    // Lenders round the payment to the cent and settle the last few dollars
    // with the final one, so a crumb left over doesn't add a whole month.
    if (bal - principal > 0 && bal - principal < payment * 0.01) principal = bal;
    totalExtra += Math.max(0, paid - Math.min(due, payment));
    totalInterest += interest;
    bal = Math.max(0, bal - principal);

    const y = month.slice(0, 4);
    if (year?.year !== y) {
      year = { year: y, principal: 0, interest: 0, balance: 0 };
      years.push(year);
    }
    year.principal += principal;
    year.interest += interest;
    year.balance = bal;
    if (monthNumber(month) === 12 || bal <= 0.005) schedule.push({ month, balance: round2(bal) });
  }
  const done = bal <= 0.005;
  return {
    months: done ? monthsBetween(startMonth, month) : null,
    payoff_month: done ? month : null,
    never: !done,
    total_interest: round2(totalInterest),
    total_extra: round2(totalExtra),
    schedule,
    years: years.map((y) => ({
      year: y.year,
      principal: round2(y.principal),
      interest: round2(y.interest),
      balance: round2(y.balance),
    })),
  };
}

function monthsBetween(a, b) {
  const [y1, m1] = a.split('-').map(Number);
  const [y2, m2] = b.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}

// ---- Your saved plan ---------------------------------------------------------

const EMPTY_PLAN = { extra_monthly: 0, extra_annual: 0, annual_month: 12, one_time: [] };

export function getPlan(db, accountId) {
  const row = db.prepare('SELECT * FROM mortgage_plans WHERE account_id = ?').get(accountId);
  if (!row) return { ...EMPTY_PLAN };
  return {
    extra_monthly: row.extra_monthly,
    extra_annual: row.extra_annual,
    annual_month: row.annual_month,
    one_time: JSON.parse(row.one_time || '[]'),
  };
}

/** Check and tidy plan input. Anything left out keeps `base`'s value. */
export function cleanPlan(input = {}, base = EMPTY_PLAN) {
  const money = (v, name) => {
    if (v === undefined) return undefined;
    const n = v === '' || v === null ? 0 : Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 10_000_000) throw badRequest(`${name} must be 0 or more`);
    return round2(n);
  };
  const plan = { ...base };
  const monthly = money(input.extra_monthly, 'Extra each month');
  if (monthly !== undefined) plan.extra_monthly = monthly;
  const annual = money(input.extra_annual, 'Extra once a year');
  if (annual !== undefined) plan.extra_annual = annual;
  if (input.annual_month !== undefined) {
    const m = Number(input.annual_month);
    if (!Number.isInteger(m) || m < 1 || m > 12) throw badRequest('The yearly payment month must be 1 to 12');
    plan.annual_month = m;
  }
  if (input.one_time !== undefined) {
    let list = input.one_time;
    if (typeof list === 'string') {
      try {
        list = JSON.parse(list);
      } catch {
        throw badRequest('One-time payments must be a list');
      }
    }
    if (!Array.isArray(list)) throw badRequest('One-time payments must be a list');
    if (list.length > MAX_ONE_TIME) throw badRequest(`At most ${MAX_ONE_TIME} one-time payments`);
    plan.one_time = list
      .map((o) => {
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(o?.month)))
          throw badRequest('Each one-time payment needs a month (YYYY-MM)');
        const amount = money(o.amount, 'A one-time payment');
        if (!(amount > 0)) throw badRequest('Each one-time payment must be more than 0');
        return { month: o.month, amount };
      })
      .sort((a, b) => a.month.localeCompare(b.month));
  }
  return plan;
}

export function savePlan(db, accountId, input) {
  const exists = db
    .prepare("SELECT 1 FROM accounts WHERE account_id = ? AND type = 'loan' AND subtype = 'mortgage'")
    .get(accountId);
  if (!exists) return null;
  const plan = cleanPlan(input, getPlan(db, accountId));
  db.prepare(
    `INSERT INTO mortgage_plans (account_id, extra_monthly, extra_annual, annual_month, one_time, updated_at)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(account_id) DO UPDATE SET extra_monthly = excluded.extra_monthly, extra_annual = excluded.extra_annual,
      annual_month = excluded.annual_month, one_time = excluded.one_time, updated_at = excluded.updated_at`,
  ).run(accountId, plan.extra_monthly, plan.extra_annual, plan.annual_month, JSON.stringify(plan.one_time));
  return plan;
}

// ---- What the Debt tab shows -------------------------------------------------

/**
 * The monthly payment that actually pays down the loan. Escrow (taxes and
 * insurance) doesn't, so it's left out when we know it.
 */
function paymentFor(m) {
  if (m.monthly_payment > 0 && m.escrow_monthly > 0 && m.monthly_payment > m.escrow_monthly) {
    return { amount: round2(m.monthly_payment - m.escrow_monthly), from: 'payment_less_escrow' };
  }
  if (m.principal_and_interest > 0) return { amount: m.principal_and_interest, from: 'schedule' };
  if (m.monthly_payment > 0) return { amount: m.monthly_payment, from: 'payment_no_escrow' };
  return null;
}

// Average leftover over the last 3 finished months that had any activity.
function typicalLeftover(db, month) {
  const values = [];
  for (let i = 1; i <= 3; i++) {
    const s = monthSummary(db, shiftMonth(month, -i));
    if (s.income > 0 || s.spent > 0) values.push(s.leftover);
  }
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

const compare = (base, plan) =>
  base && plan && base.months != null && plan.months != null
    ? { months_sooner: base.months - plan.months, interest_saved: round2(base.total_interest - plan.total_interest) }
    : null;

function planFor(db, m, startMonth, overrides, settings, leftover) {
  const pay = paymentFor(m);
  const saved = getPlan(db, m.account_id);
  const plan = overrides ? cleanPlan(overrides, saved) : saved;
  const missing = [];
  if (m.interest_rate == null) missing.push('rate');
  if (!pay) missing.push('payment');
  const out = {
    account_id: m.account_id,
    name: m.name,
    source: m.source,
    balance: m.balance,
    interest_rate: m.interest_rate,
    monthly_payment: m.monthly_payment,
    escrow_monthly: m.escrow_monthly,
    principal_and_interest: pay?.amount ?? null,
    payment_from: pay?.from ?? null,
    saved_plan: saved,
    plan,
    is_preview: Boolean(overrides),
    missing,
  };
  if (missing.length) return out;

  const loan = { balance: m.balance, rate: m.interest_rate, payment: pay.amount, startMonth };
  out.baseline = amortize(loan);
  out.with_plan = amortize({
    ...loan,
    extraMonthly: plan.extra_monthly,
    extraAnnual: plan.extra_annual,
    annualMonth: plan.annual_month,
    oneTime: plan.one_time,
  });
  out.savings = compare(out.baseline, out.with_plan);
  out.has_extra = plan.extra_monthly > 0 || plan.extra_annual > 0 || plan.one_time.length > 0;

  // What part of your usual month-end leftover would do, on top of the plan.
  const share = Math.floor(Math.max(0, leftover) * settings.debtShare);
  if (share > 0) {
    const scenario = amortize({
      ...loan,
      extraMonthly: plan.extra_monthly + share,
      extraAnnual: plan.extra_annual,
      annualMonth: plan.annual_month,
      oneTime: plan.one_time,
    });
    out.leftover_idea = {
      typical_leftover: Math.round(leftover),
      share_percent: Math.round(settings.debtShare * 100),
      amount: share,
      payoff_month: scenario.payoff_month,
      ...compare(out.with_plan, scenario),
    };
  }
  return out;
}

export function mortgagePayoff(db, today, { accountId, overrides } = {}) {
  const startMonth = today.slice(0, 7);
  const settings = getSettings(db);
  const leftover = typicalLeftover(db, startMonth);
  const mortgages = mortgageSummary(db, today).mortgages.filter((m) => m.balance > 0);
  return {
    start_month: startMonth,
    mortgages: mortgages.map((m) =>
      planFor(db, m, startMonth, m.account_id === accountId ? overrides : null, settings, leftover),
    ),
  };
}

// ---- Month end ---------------------------------------------------------------

/**
 * Extra mortgage payments your saved plan calls for in the month after
 * `month` (month end for November is decided in early December, and the
 * payment goes out in December).
 */
export function plannedMortgageExtras(db, month) {
  const next = shiftMonth(month, 1);
  const rows = db
    .prepare(
      `
    SELECT p.*, a.name, a.balance_current FROM mortgage_plans p JOIN accounts a USING (account_id)
    WHERE a.type = 'loan' AND a.subtype = 'mortgage' AND COALESCE(a.balance_current, 0) > 0`,
    )
    .all();
  return rows
    .map((r) => {
      const parts = [];
      if (r.extra_monthly > 0) parts.push({ amount: r.extra_monthly, what: 'extra each month' });
      if (r.extra_annual > 0 && r.annual_month === monthNumber(next))
        parts.push({ amount: r.extra_annual, what: 'yearly extra' });
      for (const o of JSON.parse(r.one_time || '[]')) {
        if (o.month === next) parts.push({ amount: o.amount, what: 'one-time payment' });
      }
      const amount = round2(
        Math.min(
          r.balance_current,
          parts.reduce((s, p) => s + p.amount, 0),
        ),
      );
      return { account_id: r.account_id, name: r.name, amount, parts };
    })
    .filter((x) => x.amount > 0);
}
