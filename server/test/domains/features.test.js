// Manual accounts, rules, the debt planner, trends and "Ask your budget".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring } from '../wiring.ts';
import { simulate } from '../../src/domains/planning/debt-service.ts';
import { fakePlaid } from '../fakes.ts';
import { claudeClient } from '../../src/clients/anthropic/claude-client.ts';

const TODAY = '2026-12-15';
const config = { appPasscode: 'test-pass', encryptionKey: randomBytes(32), plaidEnv: 'sandbox', timezone: 'UTC' };
const now = () => new Date(`${TODAY}T12:00:00Z`);

function seed(db) {
  db.prepare("INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('i', 'x', 'Bank')").run();
  db.prepare(
    `INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current, balance_available)
    VALUES ('chk', 'i', 'Checking', 'depository', 'checking', 2000, 2000),
           ('cc', 'i', 'Card', 'credit', 'credit card', 3000, NULL)`,
  ).run();
  let n = 0;
  const add = (date, merchant, amount, primary, detailed = null) =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, merchant_name, amount,
      plaid_category_primary, plaid_category_detailed) VALUES (?, 'chk', ?, ?, ?, ?, ?, ?)`,
      )
      .run(`t${++n}`, date, merchant.toUpperCase(), merchant, amount, primary, detailed);
  return add;
}

async function start({ claude = null } = {}) {
  const db = openDatabase(':memory:');
  const plaid = fakePlaid({ link: { removeItem: async () => {} } });
  const app = createApp({ ...buildTestWiring(db, { plaid, claude, config, now }), getConfig: () => config });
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

test('manual accounts count toward net worth and are never synced or unlinked', async () => {
  const { db, server, call } = await start();
  try {
    const kinds = await call('GET', '/api/manual-accounts');
    assert.ok(kinds.body.kinds.some((k) => k.id === 'vehicle'));

    const car = await call('POST', '/api/manual-accounts', { name: 'Civic', kind: 'vehicle', balance: 15000 });
    assert.equal(car.status, 201);
    const loan = await call('POST', '/api/manual-accounts', {
      name: 'Car loan',
      kind: 'auto_loan',
      balance: 9000,
      interest_rate: 6.5,
      min_payment: 300,
    });
    await call('POST', '/api/manual-accounts', { name: 'Wallet', kind: 'cash', balance: 120 });
    assert.equal((await call('POST', '/api/manual-accounts', { name: 'x', kind: 'nope', balance: 1 })).status, 400);
    assert.equal((await call('POST', '/api/manual-accounts', { name: 'x', kind: 'cash', balance: -5 })).status, 400);

    const nw = buildTestWiring(db).services.netWorthService.getCurrentNetWorth();
    assert.equal(nw.other_assets, 15000);
    assert.equal(nw.cash, 120);
    assert.equal(nw.liabilities, 9000);
    assert.equal(nw.net_worth, 15000 + 120 - 9000);
    // A snapshot for today is recorded so the chart moves right away.
    assert.ok(db.prepare('SELECT 1 FROM net_worth_snapshots WHERE date = ?').get(TODAY));

    const updated = await call('PUT', `/api/manual-accounts/${loan.body.account_id}`, { balance: 8700 });
    assert.equal(updated.body.balance_current, 8700);
    assert.equal(updated.body.interest_rate, 6.5);

    // The manual group isn't a Plaid institution.
    assert.equal((await call('GET', '/api/items')).body.length, 0);
    assert.equal((await call('DELETE', '/api/items/manual')).status, 404);
    assert.equal((await call('GET', '/api/accounts')).body.filter((a) => a.manual).length, 3);

    assert.equal((await call('DELETE', `/api/manual-accounts/${car.body.account_id}`)).status, 200);
    assert.equal(buildTestWiring(db).services.netWorthService.getCurrentNetWorth().other_assets, 0);
  } finally {
    server.close();
  }
});

test('rules: editing, no duplicates, match counts and suggestions', async () => {
  const { db, server, call } = await start();
  try {
    const add = seed(db);
    add('2026-12-01', 'Costco', 120, 'GENERAL_MERCHANDISE');
    add('2026-12-05', 'Costco', 80, 'GENERAL_MERCHANDISE');
    add('2026-12-06', 'Joe Coffee', 6, 'FOOD_AND_DRINK');
    add('2026-12-07', 'Joe Coffee', 7, 'FOOD_AND_DRINK');
    buildTestWiring(db).services.ruleService.categorizeAllTransactions();
    const cats = Object.fromEntries((await call('GET', '/api/categories')).body.map((c) => [c.name, c.id]));

    const r = await call('POST', '/api/rules', { pattern: 'costco', category_id: cats.Shopping });
    assert.equal(r.status, 201);
    // Same text again replaces it instead of piling up.
    await call('POST', '/api/rules', { pattern: 'Costco', category_id: cats.Groceries });
    let rules = (await call('GET', '/api/rules')).body;
    assert.equal(rules.length, 1);
    assert.equal(rules[0].category, 'Groceries');
    assert.equal(rules[0].matches, 2);

    const preview = await call('GET', '/api/rules/preview?pattern=coffee');
    assert.equal(preview.body.matches, 2);
    assert.deepEqual(preview.body.examples, ['Joe Coffee']);

    // Edit the rule: the transactions move with it.
    await call('PUT', `/api/rules/${rules[0].id}`, { category_id: cats.Shopping });
    const costco = db
      .prepare("SELECT category_id, category_source FROM transactions WHERE merchant_name = 'Costco'")
      .all();
    assert.ok(costco.every((t) => t.category_id === cats.Shopping && t.category_source === 'rule'));

    // Moving the same merchant by hand twice suggests a rule.
    for (const id of ['t3', 't4']) await call('PATCH', `/api/transactions/${id}`, { category_id: cats.Groceries });
    const sugg = (await call('GET', '/api/rules/suggestions')).body;
    assert.deepEqual(
      sugg.map((s) => [s.pattern, s.category, s.count]),
      [['Joe Coffee', 'Groceries', 2]],
    );

    // "Always put it here" uses the same no-duplicates rule.
    await call('PATCH', '/api/transactions/t1', { category_id: cats.Groceries, remember: true });
    rules = (await call('GET', '/api/rules')).body;
    assert.equal(rules.filter((x) => x.pattern.toLowerCase() === 'costco').length, 1);
    assert.equal(rules[0].category, 'Groceries');
  } finally {
    server.close();
  }
});

const debts = [
  { account_id: 'a', name: 'Card', balance: 3000, interest_rate: 24, plan_minimum: 90 },
  { account_id: 'b', name: 'Small loan', balance: 1000, interest_rate: 8, plan_minimum: 50 },
  { account_id: 'c', name: 'Car', balance: 8000, interest_rate: 5, plan_minimum: 250 },
];

test('debt plans: avalanche saves interest, snowball clears the smallest first', () => {
  const av = simulate(debts, { extra: 300, strategy: 'avalanche', startMonth: '2026-12' });
  const sb = simulate(debts, { extra: 300, strategy: 'snowball', startMonth: '2026-12' });
  const min = simulate(debts, { extra: 0, strategy: 'minimum', startMonth: '2026-12' });
  assert.equal(av.order[0].name, 'Card');
  assert.equal(sb.order[0].name, 'Small loan');
  assert.ok(av.total_interest <= sb.total_interest);
  assert.ok(av.months < min.months);
  assert.ok(min.total_interest > av.total_interest);
  assert.equal(av.monthly_payment, 90 + 50 + 250 + 300);
  assert.equal(av.schedule.at(-1).balance, 0);
  assert.equal(av.debt_free_month, av.schedule.at(-1).month);

  // Order is where extra money goes, not when each debt finishes: a small car
  // loan with a big payment ends first, but the card still comes first.
  const mixed = simulate(
    [
      { account_id: 'car', name: 'Car loan', balance: 1200, interest_rate: 6.9, plan_minimum: 300 },
      { account_id: 'cc', name: 'Rewards Card', balance: 5000, interest_rate: 24.99, plan_minimum: 150 },
    ],
    { extra: 100, strategy: 'avalanche', startMonth: '2026-12' },
  );
  assert.deepEqual(
    mixed.order.map((o) => o.account_id),
    ['cc', 'car'],
  );
  assert.ok(mixed.order[1].paid_off_month < mixed.order[0].paid_off_month, 'the car loan still finishes first');

  // Snowball keeps today's order: A is smaller today, so extra goes to A even when B's big
  // minimum leaves B smaller after month 1. A is also the higher rate, so both strategies
  // pay the same way and cost the same.
  const twoDebts = [
    { account_id: 'A', name: 'A', balance: 1000, interest_rate: 20, plan_minimum: 25 },
    { account_id: 'B', name: 'B', balance: 1100, interest_rate: 7, plan_minimum: 500 },
  ];
  const snow = simulate(twoDebts, { extra: 200, strategy: 'snowball', startMonth: '2026-12' });
  const aval = simulate(twoDebts, { extra: 200, strategy: 'avalanche', startMonth: '2026-12' });
  assert.equal(snow.order[0].account_id, 'A');
  assert.deepEqual(snow.order, aval.order);
  assert.equal(snow.total_interest, aval.total_interest);

  // A minimum that doesn't cover the interest never finishes.
  const stuck = simulate([{ account_id: 'x', name: 'X', balance: 10000, interest_rate: 30, plan_minimum: 100 }], {
    extra: 0,
    strategy: 'avalanche',
    startMonth: '2026-12',
  });
  assert.equal(stuck.never, true);
  assert.equal(stuck.months, null);
});

test('debt plan uses saved terms, estimates missing minimums, and feeds month end', () => {
  const db = openDatabase(':memory:');
  const add = seed(db);
  db.prepare("UPDATE accounts SET interest_rate = 24.99 WHERE account_id = 'cc'").run();
  const plan = buildTestWiring(db).services.debtService.getDebtPlan(TODAY, { extra: 200 });
  assert.equal(plan.debts.length, 1);
  assert.equal(plan.debts[0].min_payment_estimated, true);
  assert.ok(plan.debts[0].plan_minimum >= 25);
  assert.ok(plan.compared_to_minimums.interest_saved > 0);
  assert.equal(plan.focus.account_id, 'cc');

  // November: $5000 in, $1000 out, so $4000 left over.
  add('2026-11-01', 'Payroll', -5000, 'INCOME');
  add('2026-11-03', 'Grocer', 1000, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  const s = buildTestWiring(db).services.allocationService.suggestAllocations('2026-11', { today: '2026-12-01' });
  const debt = s.suggestions.find((x) => x.type === 'debt');
  assert.ok(debt, 'suggests paying down the card');
  assert.equal(debt.target_id, 'cc');
  assert.match(debt.reason, /24\.99% APR/);
  // The Debt screen names the same debt month end aims at.
  assert.deepEqual(buildTestWiring(db).services.allocationService.getMonthEndDebt(TODAY), {
    debt: { account_id: 'cc', name: 'Card' },
    left_out: [],
  });

  // Below the minimum rate it's left to regular payments.
  buildTestWiring(db).services.budgetSettingsService.saveBudgetSettings({ debtMinRate: 30 });
  assert.equal(
    buildTestWiring(db)
      .services.allocationService.suggestAllocations('2026-11', { today: '2026-12-01' })
      .suggestions.find((x) => x.type === 'debt'),
    undefined,
  );
  // and the Debt screen is told why.
  assert.deepEqual(buildTestWiring(db).services.allocationService.getMonthEndDebt(TODAY), {
    debt: null,
    left_out: [{ account_id: 'cc', name: 'Card', reason: 'below_min_rate' }],
  });
  buildTestWiring(db).services.budgetSettingsService.saveBudgetSettings({ debtStrategy: 'snowball' });
  assert.equal(buildTestWiring(db).services.debtService.getDebtPlan(TODAY).strategy, 'snowball');
  buildTestWiring(db).services.budgetSettingsService.saveBudgetSettings({ debtStrategy: 'bogus' });
  assert.equal(buildTestWiring(db).services.debtService.getDebtPlan(TODAY).strategy, 'snowball');
});

test('trends compare months and call out big changes', () => {
  const db = openDatabase(':memory:');
  const add = seed(db);
  add('2026-10-10', 'Sushi', 100, 'FOOD_AND_DRINK');
  add('2026-11-10', 'Sushi', 130, 'FOOD_AND_DRINK');
  add('2026-10-12', 'Grocer', 400, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  add('2026-11-12', 'Grocer', 410, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  add('2026-11-05', 'Target', 90, 'GENERAL_MERCHANDISE');
  add('2026-12-05', 'Target', 20, 'GENERAL_MERCHANDISE');
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  const t = buildTestWiring(db).services.trendService.getSpendingTrends(TODAY);
  assert.deepEqual(t.months, ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  const dining = t.categories.find((c) => c.name === 'Dining Out');
  assert.deepEqual(dining.series.slice(3), [100, 130, 0]);
  assert.equal(dining.change_pct, 30);
  const texts = t.callouts.map((c) => c.text);
  assert.ok(
    texts.includes('In November you spent 30% more on Dining Out ($130 vs $100) than in October.'),
    texts.join('\n'),
  );
  // Nothing the month before reads as a sentence, not "up from nothing than in October".
  assert.ok(texts.includes('In November you spent $90 on Shopping; nothing in October.'), texts.join('\n'));
  // Groceries only moved 2.5%, so no callout.
  assert.ok(!t.callouts.some((c) => c.period === 'last_month' && c.name === 'Groceries'));
  // This month so far (Dec 1-15) vs Nov 1-15 for Shopping: $20 vs $90.
  assert.ok(
    texts.some((x) => x.startsWith('So far this month: 78% less on Shopping')),
    texts.join('\n'),
  );
});

test('trends say how much of this month was paid from sinking funds', () => {
  const db = openDatabase(':memory:');
  const add = seed(db);
  add('2026-11-05', 'Jiffy Lube', 60, 'TRANSPORTATION');
  add('2026-12-03', 'Jiffy Lube', 80, 'TRANSPORTATION');
  add('2026-12-05', 'Target', 20, 'GENERAL_MERCHANDISE');
  const { ruleService, trendService, fundService, budgetService } = buildTestWiring(db).services;
  ruleService.categorizeAllTransactions();
  assert.equal(trendService.getSpendingTrends(TODAY).so_far.from_funds, 0);

  const fund = fundService.createFund({ name: 'Car', monthly_amount: 50 });
  db.prepare("UPDATE transactions SET fund_id = ? WHERE merchant_name = 'Jiffy Lube'").run(fund);
  const { so_far: soFar, last_month_from_funds: lastFromFunds } = trendService.getSpendingTrends(TODAY);
  assert.equal(lastFromFunds, 60);
  assert.equal(soFar.total, 100);
  assert.equal(soFar.from_funds, 80);
  // The rest is what Budget shows as spent.
  assert.equal(budgetService.getMonthSummary('2026-12').spent, 20);
});

// A stand-in for Anthropic's SDK client, behind the real Claude client: asks for one tool, then answers.
function fakeClient(script) {
  const calls = [];
  return {
    calls,
    beta: {
      messages: {
        create: async (params) => {
          calls.push(JSON.parse(JSON.stringify(params)));
          return script(calls.length, params);
        },
      },
    },
  };
}

test('ask: uses tools against the data and returns the answer', async () => {
  const client = fakeClient((n) =>
    n === 1
      ? {
          stop_reason: 'tool_use',
          content: [
            { type: 'text', text: 'Let me check.' },
            {
              type: 'tool_use',
              id: 'tu1',
              name: 'spending_breakdown',
              input: { group_by: 'category', from: '2026-11-01', to: '2026-11-30' },
            },
          ],
        }
      : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'You spent $130 on dining out in November.' }] },
  );
  const { db, server, call } = await start({ claude: claudeClient(client) });
  try {
    const add = seed(db);
    add('2026-11-10', 'Sushi', 130, 'FOOD_AND_DRINK');
    buildTestWiring(db).services.ruleService.categorizeAllTransactions();
    assert.deepEqual((await call('GET', '/api/ask')).body, { enabled: true });
    const res = await call('POST', '/api/ask', {
      question: 'How much did I spend eating out last month?',
      history: [
        { role: 'assistant', content: 'dropped: history must start with the user' },
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'Hello!' },
      ],
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.answer, 'You spent $130 on dining out in November.');
    assert.deepEqual(res.body.tools_used, ['spending_breakdown']);

    const first = client.calls[0];
    assert.equal(first.model, 'claude-opus-5-5');
    assert.deepEqual(
      first.messages.map((m) => m.role),
      ['user', 'assistant', 'user'],
    );
    assert.match(first.messages.at(-1).content, /^Today is 2026-12-15\./);
    const toolResult = client.calls[1].messages.at(-1).content[0];
    assert.equal(toolResult.type, 'tool_result');
    const data = JSON.parse(toolResult.content);
    assert.deepEqual(data.groups, [{ name: 'Dining Out', spent: 130, transactions: 1 }]);
  } finally {
    server.close();
  }
});

test('ask: turned off without an API key, and refusals are handled', async () => {
  const off = await start();
  try {
    assert.deepEqual((await off.call('GET', '/api/ask')).body, { enabled: false });
    const res = await off.call('POST', '/api/ask', { question: 'hi' });
    assert.equal(res.status, 503);
    assert.match(res.body.error, /Anthropic API key.*Keys and services/);
  } finally {
    off.server.close();
  }

  const client = fakeClient(() => ({ stop_reason: 'refusal', content: [] }));
  const on = await start({ claude: claudeClient(client) });
  try {
    const res = await on.call('POST', '/api/ask', { question: 'something' });
    assert.equal(res.status, 200);
    assert.match(res.body.answer, /couldn't answer/);
    assert.equal((await on.call('POST', '/api/ask', { question: '  ' })).status, 400);
  } finally {
    on.server.close();
  }
});

test('rules: amount ranges, forward-only rules, hand-picked overrides and recategorizing without a rule', async () => {
  const { db, server, call } = await start();
  try {
    const add = seed(db);
    add('2026-12-01', 'Amazon', 25, 'GENERAL_MERCHANDISE'); // t1
    add('2026-12-02', 'Amazon', 400, 'GENERAL_MERCHANDISE'); // t2
    add('2026-12-03', 'Kroger', 60, 'FOOD_AND_DRINK'); // t3
    add('2026-12-04', 'Kroger', 45, 'FOOD_AND_DRINK'); // t4
    add('2026-12-20', 'Kroger', 30, 'FOOD_AND_DRINK'); // t5: after "today"
    add('2026-12-05', 'Shell', 50, 'TRANSPORTATION'); // t6
    buildTestWiring(db).services.ruleService.categorizeAllTransactions();
    const cats = Object.fromEntries((await call('GET', '/api/categories')).body.map((c) => [c.name, c.id]));
    const catOf = (id) =>
      db.prepare('SELECT category_id, category_source FROM transactions WHERE transaction_id = ?').get(id);

    // "Amazon over $100 is Housing (furniture)": only the big one moves.
    const preview = (await call('GET', '/api/rules/preview?pattern=amazon&min_amount=100')).body;
    assert.equal(preview.matches, 1);
    let r = await call('POST', '/api/rules', { pattern: 'amazon', category_id: cats.Housing, min_amount: 100 });
    assert.equal(r.status, 201);
    assert.equal(catOf('t2').category_id, cats.Housing);
    assert.equal(catOf('t1').category_id, cats.Shopping);
    assert.equal(
      (await call('POST', '/api/rules', { pattern: 'x', category_id: cats.Housing, min_amount: 50, max_amount: 10 }))
        .status,
      400,
    );

    // A forward-only rule leaves past Kroger alone but sorts new ones.
    const fwd = (await call('GET', '/api/rules/preview?pattern=kroger&apply_past=false')).body;
    assert.deepEqual([fwd.matches, fwd.past], [1, 3]);
    r = await call('POST', '/api/rules', { pattern: 'Kroger', category_id: cats.Groceries, apply_past: false });
    let rule = (await call('GET', '/api/rules')).body.find((x) => x.pattern === 'Kroger');
    assert.equal(rule.starts_on, TODAY);
    assert.equal(catOf('t3').category_id, cats['Dining Out']);
    assert.equal(catOf('t5').category_id, cats.Groceries);
    add('2026-12-21', 'Kroger', 20, 'FOOD_AND_DRINK');
    buildTestWiring(db).services.ruleService.categorizeAllTransactions();
    assert.equal(catOf('t7').category_id, cats.Groceries);

    // Switching it to "past ones too" moves the rest, but not ones picked by hand...
    await call('PATCH', '/api/transactions/t3', { category_id: cats.Health });
    r = await call('PUT', `/api/rules/${rule.id}`, { apply_past: true });
    assert.equal(catOf('t4').category_id, cats.Groceries);
    assert.deepEqual({ ...catOf('t3') }, { category_id: cats.Health, category_source: 'user' });
    // ...unless asked to.
    const byHand = (await call('GET', '/api/rules/preview?pattern=kroger')).body;
    assert.equal(byHand.by_hand, 1);
    r = await call('PUT', `/api/rules/${rule.id}`, { include_by_hand: true });
    assert.equal(r.body.released, 1);
    assert.deepEqual({ ...catOf('t3') }, { category_id: cats.Groceries, category_source: 'rule' });

    // Recategorizing without "always" makes no rule.
    const moved = (await call('PATCH', '/api/transactions/t6', { category_id: cats.Travel })).body;
    assert.equal(moved.rule, null);
    add('2026-12-06', 'Shell', 40, 'TRANSPORTATION');
    buildTestWiring(db).services.ruleService.categorizeAllTransactions();
    // With "always", only future ones if asked.
    const made = (
      await call('PATCH', '/api/transactions/t6', { category_id: cats.Travel, remember: true, apply_past: false })
    ).body;
    assert.equal(made.rule.pattern, 'Shell');
    assert.equal(catOf('t8').category_id, cats.Transportation);
    rule = (await call('GET', '/api/rules')).body.find((x) => x.pattern === 'Shell');
    assert.equal(rule.starts_on, TODAY);

    // Picking no category hands it back to the rules.
    await call('PATCH', '/api/transactions/t3', { category_id: cats.Health });
    assert.equal(catOf('t3').category_source, 'user');
    await call('PATCH', '/api/transactions/t3', { category_id: null });
    assert.deepEqual({ ...catOf('t3') }, { category_id: cats.Groceries, category_source: 'rule' });

    // The sheet asks which rule sorted a transaction: none for one you picked by hand.
    const sortedBy = (await call('GET', '/api/transactions/t3/rule')).body;
    assert.equal(sortedBy.category_id, cats.Groceries);
    assert.equal((await call('GET', '/api/transactions/t6/rule')).body, null);
    assert.equal((await call('GET', '/api/transactions/nope/rule')).status, 404);

    // Undo of the Save that made the Shell rule deletes it; a rule that is gone is a 404.
    const undone = await call('POST', `/api/rules/${made.rule.id}/undo`, { previous: made.rule.previous });
    assert.equal(undone.status, 200);
    assert.equal(typeof undone.body.recategorized, 'number');
    assert.equal(
      (await call('GET', '/api/rules')).body.find((x) => x.pattern === 'Shell'),
      undefined,
    );
    assert.equal((await call('POST', `/api/rules/${made.rule.id}/undo`, { previous: null })).status, 404);
  } finally {
    server.close();
  }
});
