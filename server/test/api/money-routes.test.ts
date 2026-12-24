// The money routes no other test calls over HTTP: a month's budget, applying and undoing a
// month end, goals, settings, deleting a fund contribution, changing several
// transactions, and checking the app's categories. Their answers and status codes.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring } from '../wiring.ts';
import type { MonthSummary } from '../../src/domains/budget/types/budget.ts';
import type { BudgetSettings } from '../../src/domains/budget/types/budget-settings.ts';
import type { GoalWithPace } from '../../src/domains/funds/types/goal.ts';
import type { FundPlan } from '../../../shared/types/funds.ts';
import type { SuggestedBudgets } from '../../../shared/types/budget.ts';
import type { OwedPart, Payback } from '../../../shared/types/owed.ts';
import type { BulkChange, MonthToCheck } from '../../../shared/types/transactions.ts';
import type { AllocationRow } from '../../src/db/types/allocation.ts';

const config = { appPasscode: 'test-pass', encryptionKey: randomBytes(32), plaidEnv: 'sandbox', timezone: 'UTC' };
const TODAY = '2026-12-04';

async function start(t: TestContext) {
  const db = openDatabase(':memory:');
  db.exec("INSERT INTO items (item_id, access_token_enc) VALUES ('i', 'x')");
  db.exec("INSERT INTO accounts (account_id, item_id, name) VALUES ('a', 'i', 'Checking')");
  db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount, plaid_category_primary)
    VALUES ('pay', 'a', '2026-11-01', 'Paycheck', -3000, 'INCOME'),
           ('food', 'a', '2026-11-05', 'Grocer', 200, 'FOOD_AND_DRINK')`);
  const now = () => new Date(`${TODAY}T12:00:00Z`);
  const app = createApp({ ...buildTestWiring(db, { config, now }), getConfig: () => config });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  // Each test reads the answer as the shape it expects.
  const call = async <T = Record<string, unknown>>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: T }> => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Passcode test-pass' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json()) as T };
  };
  const categoryId = (name: string) =>
    (db.prepare('SELECT id FROM categories WHERE name = ?').get(name) as { id: number }).id;
  return { db, call, categoryId };
}

test('API: a category budget for one month', async (t) => {
  const { call, categoryId } = await start(t);
  const dining = categoryId('Dining Out');
  assert.equal((await call('PUT', `/api/budgets/2026-11/${dining}`, { amount: -1 })).status, 400);
  const res = await call<MonthSummary>('PUT', `/api/budgets/2026-11/${dining}`, { amount: 250 });
  assert.equal(res.status, 200);
  assert.equal(res.body.month, '2026-11');
  assert.equal(res.body.categories.find((c) => c.id === dining)?.budget, 250);
  const dec = await call<MonthSummary>('GET', '/api/summary?month=2026-12');
  assert.equal(dec.body.categories.find((c) => c.id === dining)?.budget, 0);
});

test('API: applying and undoing a month end', async (t) => {
  const { db, call } = await start(t);
  const ef = () =>
    db.prepare('SELECT id, saved_amount FROM goals WHERE is_emergency_fund = 1').get() as {
      id: number;
      saved_amount: number;
    };
  assert.equal((await call('POST', '/api/months/2026-11/apply', { allocations: 'x' })).status, 400);
  assert.equal(
    (await call('POST', '/api/months/2026-11/apply', { allocations: [{ type: 'bogus', amount: 5 }] })).status,
    400,
  );
  const allocations = [{ type: 'goal', target_id: ef().id, label: 'Emergency fund', amount: 300 }];
  // December is still going: what's left over can change.
  assert.deepEqual(await call('POST', '/api/months/2026-12/apply', { allocations }), {
    status: 400,
    body: { error: "December isn't over yet" },
  });
  assert.equal(ef().saved_amount, 0);
  const applied = await call<{ applied: AllocationRow[] }>('POST', '/api/months/2026-11/apply', { allocations });
  assert.equal(applied.status, 200);
  assert.deepEqual(
    applied.body.applied.map((a) => [a.month, a.type, a.target_id, a.label, a.amount]),
    [['2026-11', 'goal', ef().id, 'Emergency fund', 300]],
  );
  assert.equal(ef().saved_amount, 300);
  assert.equal((await call('POST', '/api/months/2026-11/apply', { allocations })).status, 409);
  assert.deepEqual(await call('DELETE', '/api/months/2026-11/apply'), { status: 200, body: { undone: true } });
  assert.equal(ef().saved_amount, 0);
});

test('API: the first month with a transaction is how far back the month arrows go', async (t) => {
  const { db, call } = await start(t);
  const first = async () => (await call<{ month: string }>('GET', '/api/first-month')).body;
  assert.deepEqual(await first(), { month: '2026-11' });
  db.exec("UPDATE transactions SET date = '2027-01-02'");
  assert.deepEqual(await first(), { month: '2026-12' }, 'only later ones: this month');
  db.exec('DELETE FROM transactions');
  assert.deepEqual(await first(), { month: '2026-12' }, 'none: this month');
});

test('API: goals', async (t) => {
  const { call } = await start(t);
  assert.equal((await call('POST', '/api/goals', { name: ' ' })).status, 400);
  const created = await call<GoalWithPace>('POST', '/api/goals', {
    name: ' Trip ',
    target_amount: '1200',
    target_date: '2027-06-01',
  });
  assert.equal(created.status, 201);
  assert.deepEqual(
    [created.body.name, created.body.target_amount, created.body.target_date, created.body.saved_amount],
    ['Trip', 1200, '2027-06-01', 0],
  );
  const id = created.body.id;
  const trip = (await call<GoalWithPace[]>('GET', '/api/goals')).body.find((g) => g.id === id);
  assert.ok(trip);
  assert.deepEqual(
    [trip.remaining, trip.months_left, trip.monthly_needed, trip.from_month_end, trip.done],
    [1200, 6, 200, 0, false],
  );
  const changed = await call<GoalWithPace>('PUT', `/api/goals/${id}`, { saved_amount: '1200' });
  assert.equal(changed.body.saved_amount, 1200);
  assert.equal((await call('PUT', '/api/goals/999', { name: 'X' })).status, 404);
  const ef = (await call<GoalWithPace[]>('GET', '/api/goals')).body.find((g) => g.is_emergency_fund);
  assert.ok(ef);
  assert.equal((await call('DELETE', `/api/goals/${ef.id}`)).status, 400);
  assert.deepEqual(await call('DELETE', `/api/goals/${id}`), { status: 200, body: { deleted: id } });
});

test('API: budget settings', async (t) => {
  const { call } = await start(t);
  const before = (await call<BudgetSettings>('GET', '/api/settings')).body;
  assert.equal(before.debtStrategy, 'avalanche');
  const saved = await call<BudgetSettings>('PUT', '/api/settings', {
    debtStrategy: 'snowball',
    debtMinRate: 'x',
    unknown: 1,
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body, { ...before, debtStrategy: 'snowball' });
  assert.deepEqual((await call('GET', '/api/settings')).body, saved.body);
});

test('API: deleting a fund contribution', async (t) => {
  const { call } = await start(t);
  const fund = (await call<{ id: number }>('POST', '/api/funds', { name: 'Car' })).body.id;
  const put = (await call<{ id: number }>('POST', `/api/funds/${fund}/contributions`, { amount: 100 })).body.id;
  const res = await call<FundPlan>('DELETE', `/api/fund-contributions/${put}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.funds[0].balance, 0);
  assert.equal((await call('DELETE', `/api/fund-contributions/${put}`)).status, 404);
});

// Issue #148: Settings' category editor changes the usual budget through PUT /categories/:id.
test('API: changing a category budget in Settings leaves earlier months alone', async (t) => {
  const { call, categoryId } = await start(t);
  const groceries = categoryId('Groceries');
  const budgetIn = async (month: string) =>
    (await call<MonthSummary>('GET', `/api/summary?month=${month}`)).body.categories.find((c) => c.id === groceries)
      ?.budget;
  // A typo is refused, not saved as $0.
  assert.equal((await call('PUT', `/api/categories/${groceries}`, { monthly_budget: '45O' })).status, 400);
  assert.equal((await call('POST', '/api/categories', { name: 'Pets', monthly_budget: '45O' })).status, 400);
  // Nor is anything else that isn't a plain number (PR #154 review).
  for (const monthly_budget of [' ', '0x10', '1e3', true, -5])
    assert.equal(
      (await call('PUT', `/api/categories/${groceries}`, { monthly_budget })).status,
      400,
      `${monthly_budget}`,
    );
  const rounded = await call<{ monthly_budget: number }>('POST', '/api/categories', {
    name: 'Pets',
    monthly_budget: '12.345',
  });
  assert.equal(rounded.body.monthly_budget, 12.35, 'rounded to cents');
  assert.equal((await call('PUT', `/api/categories/${groceries}`, { monthly_budget: 300 })).status, 200);
  // Today is in December: November, the first month with data, keeps the old (no) budget.
  assert.deepEqual([await budgetIn('2026-11'), await budgetIn('2026-12'), await budgetIn('2027-01')], [0, 300, 300]);
});

test('API: budgets suggested from spending, then set for every month in one request', async (t) => {
  const { db, call, categoryId } = await start(t);
  const groceries = categoryId('Groceries');
  db.prepare("UPDATE transactions SET category_id = ? WHERE transaction_id = 'food'").run(groceries);
  db.prepare("UPDATE transactions SET category_id = ? WHERE transaction_id = 'pay'").run(categoryId('Income'));
  const suggested = await call<SuggestedBudgets>('GET', '/api/budgets/suggested?months=3');
  assert.equal(suggested.status, 200);
  assert.equal(suggested.body.months, 1); // only November has spending
  assert.deepEqual(suggested.body.categories, [
    { category_id: groceries, name: 'Groceries', budget: 0, average: 200, suggested: 200 },
  ]);
  assert.equal((await call('GET', '/api/budgets/suggested?months=nope')).status, 200); // falls back to 3

  assert.equal((await call('PUT', '/api/budgets/2026-12', { budgets: 'all' })).status, 400);
  // Only this month (December) can set every month after it (PR #154 review).
  for (const month of ['2027-01', '2026-11'])
    assert.equal(
      (await call('PUT', `/api/budgets/${month}`, { budgets: [{ category_id: groceries, amount: 200 }] })).status,
      400,
    );
  const res = await call<MonthSummary>('PUT', '/api/budgets/2026-12', {
    budgets: [{ category_id: groceries, amount: 200 }],
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.categories.find((c) => c.id === groceries)?.budget, 200);
  const jan = await call<MonthSummary>('GET', '/api/summary?month=2027-01');
  assert.equal(jan.body.categories.find((c) => c.id === groceries)?.budget, 200);
  // The 4th: too early in the month for the on-track line.
  assert.equal((await call<MonthSummary>('GET', '/api/summary')).body.projected, undefined);
});

test('API: money owed back, from marking a charge to unlinking what paid it', async (t) => {
  const { db, call, categoryId } = await start(t);
  db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount)
    VALUES ('zelle', 'a', '2026-11-20', 'Zelle from Sam', -90)`);
  const groceries = categoryId('Groceries');
  const split = await call<{ splits: { id: number; owed_by: string | null }[] }>(
    'PUT',
    '/api/transactions/food/splits',
    {
      splits: [
        { category_id: groceries, amount: 110 },
        { category_id: groceries, amount: 90, owed_by: 'Sam' },
      ],
    },
  );
  assert.equal(split.status, 200);
  const sam = split.body.splits.find((p) => p.owed_by === 'Sam')!.id;
  const owed = async () => (await call<OwedPart[]>('GET', '/api/owed')).body.map((p) => [p.split_id, p.remaining]);
  assert.deepEqual(await owed(), [[sam, 90]]);

  const link = await call<OwedPart>('POST', `/api/owed/${sam}/paybacks`, { transaction_id: 'zelle' });
  assert.deepEqual([link.status, link.body.remaining], [201, 0]);
  assert.deepEqual(await owed(), []);
  const links = await call<Payback[]>('GET', '/api/transactions/zelle/paybacks');
  assert.deepEqual(
    links.body.map((p) => [p.charge_id, p.amount]),
    [['food', 90]],
  );

  const unlinked = await call<OwedPart>('DELETE', `/api/paybacks/${links.body[0].id}`);
  assert.equal(unlinked.body.remaining, 90);
  assert.equal((await call('DELETE', `/api/paybacks/${links.body[0].id}`)).status, 404);

  const closed = await call<OwedPart>('PUT', `/api/owed/${sam}/closed`, { closed: true });
  assert.equal(closed.body.closed_on, TODAY);
  assert.deepEqual(await owed(), []);
  assert.equal((await call('PUT', '/api/owed/none/closed', { closed: true })).status, 404);

  const removed = (body: unknown) => call('PUT', '/api/transactions/food/splits', body);
  assert.equal((await removed({ splits: [] })).status, 400);
  assert.equal((await removed({ splits: [], removed_owed: [sam] })).status, 200);
});

test('API: changing several transactions, and putting them back', async (t) => {
  const { db, call, categoryId } = await start(t);
  const categoryOf = (id: string) =>
    db.prepare('SELECT category_id, category_source FROM transactions WHERE transaction_id = ?').get(id);
  const groceries = categoryId('Groceries');
  assert.equal((await call('PATCH', '/api/transactions', { ids: [], category_id: groceries })).status, 400);
  const res = await call<BulkChange>('PATCH', '/api/transactions', { ids: ['food'], category_id: groceries });
  assert.equal(res.status, 200);
  assert.equal(res.body.changed, 1);
  assert.deepEqual({ ...categoryOf('food') }, { category_id: groceries, category_source: 'user' });
  assert.equal((await call('POST', '/api/transactions/restore', {})).status, 400);
  const undo = await call('POST', '/api/transactions/restore', { transactions: res.body.before });
  assert.equal(undo.status, 200);
  // Back to the category the app picks.
  assert.deepEqual({ ...categoryOf('food') }, { category_id: categoryId('Dining Out'), category_source: 'plaid' });
});

test("API: the app's categories to check, and saying one is right", async (t) => {
  const { db, call, categoryId } = await start(t);
  db.prepare("UPDATE transactions SET category_id = ?, category_source = 'plaid' WHERE transaction_id = 'food'").run(
    categoryId('Dining Out'),
  );
  const count = async () => (await call<MonthToCheck[]>('GET', '/api/transactions/to-check')).body;
  const list = async () =>
    (await call<{ transaction_id: string }[]>('GET', '/api/transactions?to_check=true')).body.map(
      (r) => r.transaction_id,
    );
  assert.deepEqual(await count(), [
    { month: '2026-11', count: 1 },
    { month: '2026-12', count: 0 },
  ]);
  assert.deepEqual(await list(), ['food']);
  assert.equal((await call('PUT', '/api/transactions/checked', {})).status, 400);
  const saved = await call('PUT', '/api/transactions/checked', {
    transactions: [{ transaction_id: 'food', category_id: categoryId('Dining Out') }],
  });
  assert.deepEqual([saved.status, saved.body], [200, { saved: 1 }]);
  assert.equal((await count())[0].count, 0);
  assert.deepEqual(await list(), []);
});
