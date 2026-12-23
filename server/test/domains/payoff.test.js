// Mortgage payoff planner: payoff date and interest, extra payments, saving a
// plan, and month end suggesting the planned extra payments.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring } from '../wiring.ts';
import { amortize, cleanPlan } from '../../src/domains/planning/mortgage-payoff-service.ts';

const TODAY = '2026-12-04';
const config = { appPasscode: 'test-pass', encryptionKey: randomBytes(32), plaidEnv: 'sandbox', timezone: 'UTC' };

async function start() {
  const db = openDatabase(':memory:');
  const now = () => new Date(`${TODAY}T12:00:00Z`);
  const app = createApp({ ...buildTestWiring(db, { config, now }), getConfig: () => config });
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

// $300k at 6.5% for 30 years: about $1,896.20 a month and $382.6k of interest.
const LOAN = { balance: 300000, rate: 6.5, payment: 1896.2, startMonth: '2026-12' };

test('on schedule, a 30-year loan takes 30 years and the textbook interest', () => {
  const p = amortize(LOAN);
  assert.equal(p.payoff_month, '2056-12');
  assert.equal(p.months, 360);
  assert.ok(Math.abs(p.total_interest - 382632) < 50, `interest ${p.total_interest}`);
  assert.equal(p.schedule.at(-1).balance, 0);
  const firstYear = p.years[0];
  assert.equal(firstYear.year, '2027');
  assert.ok(Math.abs(firstYear.principal + firstYear.interest - 1896.2 * 12) < 0.05);
});

test('extra monthly, yearly and one-time payments each bring the payoff date in', () => {
  const base = amortize(LOAN);
  const monthly = amortize({ ...LOAN, extraMonthly: 200 });
  const annual = amortize({ ...LOAN, extraAnnual: 2400, annualMonth: 12 });
  const lump = amortize({ ...LOAN, oneTime: [{ month: '2027-01', amount: 20000 }] });
  for (const p of [monthly, annual, lump]) {
    assert.ok(p.months < base.months);
    assert.ok(p.total_interest < base.total_interest);
  }
  // $200 a month beats $2,400 once a year: the money goes in sooner.
  assert.ok(monthly.total_interest < annual.total_interest);
  assert.ok(monthly.total_extra >= 200 * (monthly.months - 1));
  assert.equal(lump.total_extra, 20000);
  // A lump bigger than the balance just pays it off.
  assert.equal(amortize({ ...LOAN, oneTime: [{ month: '2027-01', amount: 1e6 }] }).months, 1);
});

test('a payment below the interest never finishes', () => {
  const p = amortize({ ...LOAN, payment: 1000 });
  assert.equal(p.never, true);
  assert.equal(p.payoff_month, null);
  assert.equal(amortize({ ...LOAN, payment: 1000, extraMonthly: 1000 }).never, false);
});

test('plan input is checked', () => {
  assert.throws(() => cleanPlan({ extra_monthly: -5 }), /0 or more/);
  assert.throws(() => cleanPlan({ annual_month: 13 }), /1 to 12/);
  assert.throws(() => cleanPlan({ one_time: [{ month: '2027-13', amount: 5 }] }), /YYYY-MM/);
  assert.throws(() => cleanPlan({ one_time: [{ month: '2027-01', amount: 0 }] }), /more than 0/);
  const p = cleanPlan({
    extra_monthly: '150.555',
    one_time: JSON.stringify([
      { month: '2028-03', amount: 9 },
      { month: '2027-06', amount: 5 },
    ]),
  });
  assert.equal(p.extra_monthly, 150.56);
  assert.deepEqual(
    p.one_time.map((o) => o.month),
    ['2027-06', '2028-03'],
  );
});

test('the Debt tab shows the payoff date, saves a plan, previews other numbers, and month end suggests it', async () => {
  const { db, server, call } = await start();
  try {
    // A mortgage entered by hand: $2,300 a month, $403.80 of it escrow.
    const mtg = (
      await call('POST', '/api/manual-accounts', {
        name: 'Home',
        kind: 'mortgage',
        balance: 300000,
        interest_rate: 6.5,
        min_payment: 2300,
        escrow_monthly: 403.8,
      })
    ).body;

    let res = await call('GET', '/api/mortgage-payoff');
    assert.equal(res.status, 200);
    let m = res.body.mortgages[0];
    assert.equal(m.principal_and_interest, 1896.2);
    assert.equal(m.payment_from, 'payment_less_escrow');
    assert.equal(m.baseline.payoff_month, '2056-12');
    assert.equal(m.has_extra, false);
    assert.equal(m.savings.months_sooner, 0);

    // Save $250/mo plus $3,000 every April.
    res = await call('PUT', `/api/mortgages/${mtg.account_id}/plan`, {
      extra_monthly: 250,
      extra_annual: 3000,
      annual_month: 4,
    });
    assert.equal(res.status, 200);
    m = (await call('GET', '/api/mortgage-payoff')).body.mortgages[0];
    assert.deepEqual(m.saved_plan, { extra_monthly: 250, extra_annual: 3000, annual_month: 4, one_time: [] });
    assert.ok(m.savings.months_sooner > 100, `sooner ${m.savings.months_sooner}`);
    assert.ok(m.savings.interest_saved > 100000);

    // Trying other numbers doesn't save them.
    const preview = (
      await call('GET', `/api/mortgage-payoff?account_id=${mtg.account_id}&extra_monthly=0&extra_annual=0`)
    ).body.mortgages[0];
    assert.equal(preview.is_preview, true);
    assert.equal(preview.with_plan.payoff_month, '2056-12');
    assert.equal((await call('GET', '/api/mortgage-payoff')).body.mortgages[0].saved_plan.extra_monthly, 250);

    assert.equal((await call('PUT', `/api/mortgages/${mtg.account_id}/plan`, { extra_monthly: -1 })).status, 400);
    assert.equal((await call('PUT', '/api/mortgages/nope/plan', { extra_monthly: 1 })).status, 404);

    // Add a one-time payment due in January.
    await call('PUT', `/api/mortgages/${mtg.account_id}/plan`, { one_time: [{ month: '2027-01', amount: 5000 }] });

    // November's month end (decided in December, paid in December): just the monthly extra.
    assert.deepEqual(
      buildTestWiring(db)
        .services.allocationService.getPlannedMortgageExtras('2026-11')
        .map((x) => x.amount),
      [250],
    );
    // December's (paid in January): monthly plus the one-time payment.
    assert.deepEqual(
      buildTestWiring(db)
        .services.allocationService.getPlannedMortgageExtras('2026-12')
        .map((x) => x.amount),
      [5250],
    );
    // March's (paid in April): monthly plus the yearly extra.
    assert.deepEqual(
      buildTestWiring(db)
        .services.allocationService.getPlannedMortgageExtras('2027-03')
        .map((x) => x.amount),
      [3250],
    );

    // With $4,000 of leftover in November, month end suggests the extra payment.
    db.prepare("INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('b', 'x', 'Bank')").run();
    db.prepare(
      "INSERT INTO accounts (account_id, item_id, name, type) VALUES ('chk', 'b', 'Checking', 'depository')",
    ).run();
    db.prepare(
      `INSERT INTO transactions (transaction_id, account_id, date, name, amount, plaid_category_primary)
      VALUES ('pay', 'chk', '2026-11-15', 'Paycheck', -4000, 'INCOME')`,
    ).run();
    buildTestWiring(db).services.ruleService.categorizeAllTransactions();
    const { suggestions } = buildTestWiring(db).services.allocationService.suggestAllocations('2026-11', {
      today: '2026-12-01',
    });
    const extra = suggestions.find((s) => s.type === 'debt' && s.target_id === mtg.account_id);
    assert.equal(extra.amount, 250);
    assert.match(extra.reason, /payoff plan/);
    // The mortgage isn't suggested twice.
    assert.equal(suggestions.filter((s) => s.target_id === mtg.account_id).length, 1);
    // The Debt screen hears month end leaves it out of "Pay extra here", and why.
    assert.deepEqual((await call('GET', '/api/month-end-debt')).body, {
      debt: null,
      left_out: [{ account_id: mtg.account_id, name: 'Home', reason: 'own_payoff_plan' }],
    });

    // With leftover history, the planner shows what part of it would do.
    m = (await call('GET', '/api/mortgage-payoff')).body.mortgages[0];
    assert.equal(m.leftover_idea.typical_leftover, 4000);
    assert.equal(m.leftover_idea.amount, 2000);
    assert.ok(m.leftover_idea.months_sooner > 0);
  } finally {
    server.close();
  }
});

test('a mortgage without a rate asks for it instead of guessing', async () => {
  const { server, call } = await start();
  try {
    await call('POST', '/api/manual-accounts', { name: 'Home', kind: 'mortgage', balance: 200000, min_payment: 1500 });
    const m = (await call('GET', '/api/mortgage-payoff')).body.mortgages[0];
    assert.deepEqual(m.missing, ['rate']);
    assert.equal(m.baseline, undefined);
  } finally {
    server.close();
  }
});

test('a payoff plan is only saved for a mortgage', async () => {
  const { db, server, call } = await start();
  try {
    const car = (await call('POST', '/api/manual-accounts', { name: 'Car loan', kind: 'auto_loan', balance: 9000 }))
      .body;
    let res = await call('PUT', `/api/mortgages/${car.account_id}/plan`, { extra_monthly: 100 });
    assert.equal(res.status, 404, 'a car loan is not a mortgage');
    res = await call('PUT', '/api/mortgages/nope/plan', { extra_monthly: 100 });
    assert.equal(res.status, 404, 'no such account');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mortgage_plans').get().n, 0);
  } finally {
    server.close();
    db.close();
  }
});
