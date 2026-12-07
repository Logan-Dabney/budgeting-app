// Retirement projection: the math, your actual savings, and the API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase, dataFor } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring } from '../wiring.ts';
import { categorizeAll } from '../../src/domains/transactions/categorize.ts';
import {
  project,
  simulate,
  ageReaching,
  fiNumber,
  realReturn,
  cleanPlan,
  PLAN_DEFAULTS,
} from '../../src/domains/planning/retirement.ts';
import { fakePlaid } from '../fakes.ts';

const TODAY = '2026-12-04';
const config = { appPasscode: 'test-pass', encryptionKey: randomBytes(32), plaidEnv: 'sandbox', timezone: 'UTC' };

async function start() {
  const db = openDatabase(':memory:');
  const app = createApp({
    ...buildTestWiring(db),
    plaid: fakePlaid(),
    config,
    now: () => new Date(`${TODAY}T12:00:00Z`),
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Passcode test-pass' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  return { db, server, call };
}

test('the FI number is spending beyond other income divided by the withdrawal rate', () => {
  assert.equal(fiNumber({ spending: 40000, withdrawalPct: 4 }), 1_000_000);
  assert.equal(fiNumber({ spending: 40000, otherIncome: 20000, withdrawalPct: 4 }), 500_000);
  assert.equal(fiNumber({ spending: 10000, otherIncome: 20000, withdrawalPct: 4 }), 0);
});

test('real return takes inflation out', () => {
  assert.ok(Math.abs(realReturn(7, 3) - 0.038835) < 1e-5);
  assert.equal(realReturn(3, 3), 0);
});

test('with no growth, savings add up month by month', () => {
  // $100k + $1,000 a month reaches $160k in exactly 5 years.
  assert.equal(ageReaching({ age: 30, start: 100000, monthlySavings: 1000, realRate: 0, target: 160000 }), 35);
  // Already there.
  assert.equal(ageReaching({ age: 30, start: 200000, monthlySavings: 0, realRate: 0, target: 160000 }), 30);
  // Never: saving nothing with no growth.
  assert.equal(ageReaching({ age: 30, start: 1, monthlySavings: 0, realRate: 0, target: 160000 }), null);
  // Home equity counts toward the target.
  assert.equal(
    ageReaching({ age: 30, start: 100000, monthlySavings: 1000, realRate: 0, target: 160000, extra: 60000 }),
    30,
  );
});

test('money that grows compounds monthly to the stated yearly rate', () => {
  const { points } = simulate({
    age: 40,
    start: 100000,
    monthlySavings: 0,
    retireAge: 50,
    endAge: 50,
    realRate: 0.05,
    spending: 0,
  });
  assert.equal(points.length, 11);
  assert.ok(Math.abs(points[10].balance - 100000 * 1.05 ** 10) < 2);
});

test('withdrawals run the money down, and other income slows them', () => {
  // $500k, no growth, $50k a year: gone in 10 years.
  const a = simulate({
    age: 60,
    start: 500000,
    monthlySavings: 0,
    retireAge: 60,
    endAge: 95,
    realRate: 0,
    spending: 50000,
  });
  assert.equal(a.depleted_age, 70);
  assert.equal(a.points.at(-1).balance, 0);
  // $25k a year of Social Security from 67 stretches it.
  const b = simulate({
    age: 60,
    start: 500000,
    monthlySavings: 0,
    retireAge: 60,
    endAge: 95,
    realRate: 0,
    spending: 50000,
    otherIncome: 25000,
    otherIncomeAge: 67,
  });
  assert.ok(b.depleted_age > 70);
  // Covering it all with other income from day one: it lasts.
  const c = simulate({
    age: 60,
    start: 500000,
    monthlySavings: 0,
    retireAge: 60,
    endAge: 95,
    realRate: 0,
    spending: 50000,
    otherIncome: 50000,
    otherIncomeAge: 60,
  });
  assert.equal(c.depleted_age, null);
});

test('the projection finds the FI age, the savings needed, and a range', () => {
  const p = project({
    ...PLAN_DEFAULTS,
    age: 30,
    start: 100000,
    retire_age: 50,
    annual_spending: 40000,
    monthly_savings: 2000,
    home_equity: 0,
    birth_year_assumed: 1996,
  });
  assert.equal(p.fi_number, 1_000_000);
  assert.ok(p.fi_age > 30 && p.fi_age < 60, `fi age ${p.fi_age}`);
  assert.equal(p.fi_year, Math.floor(1996 + p.fi_age));
  // Lower returns take longer, higher returns are quicker.
  assert.ok(p.range.low_return > p.fi_age && p.range.high_return < p.fi_age);
  // Saving exactly the "needed" amount gets you to the FI number at 50.
  const exact = ageReaching({
    age: 30,
    start: 100000,
    monthlySavings: p.monthly_needed,
    realRate: realReturn(7, 3),
    target: 1_000_000,
  });
  assert.ok(Math.abs(exact - 50) <= 0.1, `reached at ${exact}`);
  assert.equal(p.points[0].age, 30);
  assert.equal(p.points.at(-1).age, 95);
  // At the 4% rule with a ~3.9% real return the money lasts to 95.
  if (p.at_retirement >= p.fi_number) assert.ok(p.lasts);
});

test('plan input is checked', () => {
  assert.throws(() => cleanPlan({ return_pct: 'abc' }), /return_pct/);
  assert.throws(() => cleanPlan({ withdrawal_pct: 0 }), /withdrawal_pct/);
  assert.throws(() => cleanPlan({ retire_age: 70, end_age: 65 }), /end age/);
  const p = cleanPlan({ birth_year: '1994', include_home: 'true', annual_spending: '' });
  assert.equal(p.birth_year, 1994);
  assert.equal(p.include_home, true);
  assert.equal(p.annual_spending, null);
});

test('the API uses your real balances and savings, and saves a plan', async () => {
  const { db, server, call } = await start();
  try {
    db.prepare(
      "INSERT INTO items (item_id, access_token_enc, institution_name, kind) VALUES ('rh', 'x', 'Robinhood', 'investments')",
    ).run();
    db.prepare("INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('b', 'x', 'Bank')").run();
    db.prepare(
      "INSERT INTO items (item_id, access_token_enc, institution_name, kind) VALUES ('m', '', 'Added by you', 'manual')",
    ).run();
    const acct = db.prepare(
      'INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current) VALUES (?, ?, ?, ?, ?, ?)',
    );
    acct.run('inv', 'rh', 'Robinhood', 'investment', 'brokerage', 50000);
    acct.run('chk', 'b', 'Checking', 'depository', 'checking', 20000);
    acct.run('home', 'm', 'House', 'other', 'property', 400000);
    acct.run('mtg', 'm', 'Mortgage', 'loan', 'mortgage', 300000);
    // Two months of $6,000 pay and $4,000 of spending.
    const t =
      db.prepare(`INSERT INTO transactions (transaction_id, account_id, date, name, amount, plaid_category_primary)
      VALUES (?, 'chk', ?, ?, ?, ?)`);
    for (const m of ['2026-10', '2026-11']) {
      t.run(`pay-${m}`, `${m}-15`, 'Paycheck', -6000, 'INCOME');
      t.run(`rent-${m}`, `${m}-01`, 'Groceries', 4000, 'FOOD_AND_DRINK');
    }
    categorizeAll(dataFor(db));

    let r = (await call('GET', '/api/retirement')).body;
    assert.equal(r.needs_birth_year, true);
    assert.equal(r.actuals.investments, 50000);
    assert.equal(r.actuals.months, 2);
    assert.equal(r.actuals.savings, 2000);
    assert.equal(r.actuals.savings_rate, 33.3);
    assert.equal(r.actuals.home_equity, 100000);
    // $20k of cash minus 3 months of $4k spending.
    assert.equal(r.actuals.spare_cash, 8000);
    assert.equal(r.used.start, 50000);
    assert.equal(r.used.monthly_savings, 2000);
    assert.equal(r.used.annual_spending, 48000);
    assert.equal(r.used.savings_from, 'actual');
    assert.equal(r.projection.age, 30);
    assert.equal(r.projection.fi_number, 1_200_000);

    // Trying numbers doesn't save them.
    const preview = (await call('GET', '/api/retirement?include_home=true&include_cash=true&monthly_savings=3000'))
      .body;
    assert.equal(preview.is_preview, true);
    assert.equal(preview.used.start, 58000);
    assert.equal(preview.used.home_equity, 100000);
    assert.ok(preview.projection.fi_age < r.projection.fi_age);
    assert.equal((await call('GET', '/api/retirement')).body.saved_plan.include_home, false);

    // Bad input is a 400.
    assert.equal((await call('GET', '/api/retirement?withdrawal_pct=50')).status, 400);

    // Save a plan.
    const saved = await call('PUT', '/api/retirement/plan', {
      birth_year: 1991,
      retire_age: 55,
      annual_spending: 60000,
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.needs_birth_year, false);
    assert.equal(saved.body.projection.age, 35);
    assert.equal(saved.body.used.spending_from, 'plan');
    assert.equal(saved.body.projection.fi_number, 1_500_000);
    r = (await call('GET', '/api/retirement')).body;
    assert.equal(r.saved_plan.retire_age, 55);
    // Clearing spending goes back to your actual spending.
    r = (await call('PUT', '/api/retirement/plan', { annual_spending: null })).body;
    assert.equal(r.used.annual_spending, 48000);
  } finally {
    server.close();
  }
});
