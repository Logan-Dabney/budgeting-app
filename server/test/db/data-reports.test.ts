import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildStores, buildTestWiring } from '../wiring.ts';
import { INVESTMENT_ACCOUNT_TYPES } from '../../src/config/constants.ts';
import type { IClaudeClient } from '../../src/clients/anthropic/interfaces/claude-client.ts';

// node:sqlite rows have no prototype; copy them to compare with plain objects.
const plain = <T extends object>(list: T[]) => list.map((r) => ({ ...r }));

// A database with a few accounts, three categories of our own and a handful of
// transactions, written with plain SQL so the reads are checked on their own.
function setup() {
  const db = openDatabase(':memory:');
  const stores = buildStores(db);
  const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
  const category = (name: string, kind: string, budget = 0, sortOrder = 100) =>
    Number(
      run(
        'INSERT INTO categories (name, kind, monthly_budget, sort_order) VALUES (?, ?, ?, ?)',
        name,
        kind,
        budget,
        sortOrder,
      ).lastInsertRowid,
    );
  run("INSERT INTO items (item_id, access_token_enc, institution_name, kind) VALUES ('bank', '', 'Bank', 'bank')");
  run("INSERT INTO items (item_id, access_token_enc, institution_name, kind) VALUES ('hand', '', 'Manual', 'manual')");
  const account = (id: string, item: string, name: string, type: string, subtype: string, balance: number | null) =>
    run(
      'INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      item,
      name,
      type,
      subtype,
      balance,
    );
  account('chk', 'bank', 'Checking', 'depository', 'checking', 1500);
  account('sav', 'bank', 'Savings', 'depository', 'savings', 9000);
  account('card', 'bank', 'Card', 'credit', 'credit card', 400);
  const txn = (id: string, date: string, amount: number, categoryId: number | null, name = `Txn ${id}`, extra = {}) => {
    const t = { account_id: 'chk', merchant_name: null, pending: 0, plaid_category_detailed: null, ...extra };
    run(
      `INSERT INTO transactions (transaction_id, account_id, date, name, merchant_name, amount, pending,
        plaid_category_detailed, category_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      t.account_id,
      date,
      name,
      t.merchant_name,
      amount,
      t.pending,
      t.plaid_category_detailed,
      categoryId,
    );
  };
  const split = (
    transactionId: string,
    categoryId: number,
    amount: number,
    note: string,
    taxTag: string | null = null,
  ) =>
    run(
      'INSERT INTO transaction_splits (transaction_id, category_id, amount, note, tax_tag) VALUES (?, ?, ?, ?, ?)',
      transactionId,
      categoryId,
      amount,
      note,
      taxTag,
    );
  const food = category('T Food', 'expense', 100, 1);
  const fun = category('T Fun', 'expense', 50, 2);
  const pay = category('T Pay', 'income', 0, 3);
  const move = category('T Move', 'transfer', 0, 4);
  return { db, stores, reports: stores.reports, run, account, txn, split, food, fun, pay, move };
}

test('budget: every category with its month budget and what moved through it', () => {
  const { reports, run, txn, split, food, fun, pay } = setup();
  run("INSERT INTO month_budgets (month, category_id, amount) VALUES ('2026-11', ?, 150)", food);
  txn('a', '2026-11-03', 30, food);
  txn('b', '2026-11-20', 50, food);
  split('b', food, 20, 'food part');
  split('b', fun, 30, 'fun part');
  txn('c', '2026-11-30', -2000, pay);
  txn('d', '2026-12-01', 99, food);
  txn('e', '2026-10-31', 99, food);

  const nov = reports.budget.getMonthCategoriesInDisplayOrder('2026-11-01', '2026-11-30', '2026-11');
  const mine = nov.filter((c) => c.name.startsWith('T '));
  assert.deepEqual(
    mine.map((c) => [c.name, c.kind, c.budget, c.net]),
    [
      ['T Food', 'expense', 150, 50],
      ['T Fun', 'expense', 50, 30],
      ['T Pay', 'income', 0, -2000],
      ['T Move', 'transfer', 0, 0],
    ],
  );
  const sorted = [...nov].sort((x, y) => x.sort_order - y.sort_order || x.name.localeCompare(y.name));
  assert.deepEqual(
    nov.map((c) => c.id),
    sorted.map((c) => c.id),
    'in sort order',
  );
  const oct = reports.budget.getMonthCategoriesInDisplayOrder('2026-10-01', '2026-10-31', '2026-10');
  const octFood = oct.find((c) => c.id === food);
  assert.ok(octFood);
  assert.deepEqual([octFood.budget, octFood.net], [100, 99], 'no month budget: the usual one');
});

test('monthly report: net worth snapshots, investment money (investment activity store) and spending lines', () => {
  const { stores, reports, run, account, txn, split, food, fun, pay } = setup();
  const snapshots = stores.netWorthSnapshots;
  const snap = (date: string, netWorth: number) =>
    run(
      'INSERT INTO net_worth_snapshots (date, cash, investments, other_assets, liabilities, net_worth) VALUES (?, 1, 2, 3, 4, ?)',
      date,
      netWorth,
    );
  assert.equal(snapshots.getLastNetWorthSnapshotBefore('2026-11-01'), undefined);
  snap('2026-10-31', 100);
  snap('2026-11-15', 200);
  snap('2026-11-30', 300);
  snap('2026-12-02', 400);
  assert.equal(snapshots.getLastNetWorthSnapshotBefore('2026-11-01')?.net_worth, 100);
  assert.deepEqual(
    { ...snapshots.getFirstNetWorthSnapshotBetween('2026-11-01', '2026-11-30') },
    {
      date: '2026-11-15',
      cash: 1,
      investments: 2,
      other_assets: 3,
      liabilities: 4,
      net_worth: 200,
    },
  );
  assert.equal(snapshots.getLastNetWorthSnapshotOnOrBefore('2026-11-30')?.net_worth, 300);
  assert.equal(snapshots.getFirstNetWorthSnapshotBetween('2026-09-01', '2026-09-30'), undefined);

  assert.equal(stores.accounts.getAccountsOfType(INVESTMENT_ACCOUNT_TYPES).length > 0, false);
  assert.equal(
    stores.investmentActivity.getInvestmentCashTotal('dividends', '2026-11-01', '2026-11-30'),
    null,
    'nothing yet',
  );
  account('ira', 'bank', 'IRA', 'investment', 'ira', 5000);
  assert.equal(stores.accounts.getAccountsOfType(INVESTMENT_ACCOUNT_TYPES).length > 0, true);
  const inv = (id: string, date: string, type: string, subtype: string, amount: number) =>
    run(
      `INSERT INTO investment_transactions (investment_transaction_id, account_id, date, name, type, subtype, amount)
      VALUES (?, 'ira', ?, ?, ?, ?, ?)`,
      id,
      date,
      id,
      type,
      subtype,
      amount,
    );
  inv('div', '2026-11-05', 'cash', 'qualified dividend', -12);
  inv('int', '2026-11-06', 'cash', 'interest', -3);
  inv('dep', '2026-11-07', 'cash', 'contribution', -500);
  inv('out', '2026-11-08', 'cash', 'distribution', 200);
  inv('buy', '2026-11-09', 'buy', 'buy', 400);
  inv('old', '2026-10-09', 'cash', 'dividend', -99);
  inv('next', '2026-12-01', 'cash', 'dividend', -1000);
  inv('nextdep', '2026-12-01', 'cash', 'deposit', -1000);
  inv('nextout', '2026-12-01', 'cash', 'withdrawal', 1000);
  assert.equal(stores.investmentActivity.getInvestmentCashTotal('dividends', '2026-11-01', '2026-11-30'), 15);
  assert.equal(stores.investmentActivity.getInvestmentCashTotal('deposits', '2026-11-01', '2026-11-30'), 500);
  assert.equal(stores.investmentActivity.getInvestmentCashTotal('withdrawals', '2026-11-01', '2026-11-30'), 200);
  assert.equal(
    stores.investmentActivity.getInvestmentCashTotal('dividends', '2026-11-01'),
    1015,
    'no end date: up to now',
  );

  txn('a', '2026-11-03', 30, food, 'Grocer', { merchant_name: 'Grocer Inc' });
  txn('b', '2026-11-20', 50, food);
  split('b', food, 20, 'food part');
  split('b', fun, 30, 'fun part');
  txn('c', '2026-11-30', -2000, pay);
  txn('d', '2026-12-01', 99, food);
  const lines = reports.transactions.getExpenseLinesBetween('2026-11-01', '2026-11-30');
  assert.deepEqual(
    lines
      .map((l) => [l.transaction_id, l.split_id === null, l.amount, l.category, l.merchant_name])
      .sort((x, y) => String(x).localeCompare(String(y))),
    [
      ['a', true, 30, 'T Food', 'Grocer Inc'],
      ['b', false, 20, 'T Food', null],
      ['b', false, 30, 'T Fun', null],
    ],
  );
});

test('trends: spending per expense category in a range', () => {
  const { reports, txn, split, food, fun, pay, move } = setup();
  txn('a', '2026-11-01', 30, food);
  txn('b', '2026-11-30', 50, food);
  split('b', food, 20, 'x');
  split('b', fun, 30, 'y');
  txn('c', '2026-11-10', -900, pay);
  txn('d', '2026-11-10', 300, move);
  txn('e', '2026-12-01', 99, food);
  const got = reports.trends.getSpendingByCategory('2026-11-01', '2026-11-30');
  assert.deepEqual(
    got.map((r) => [r.id, r.name, r.amount]).sort((x, y) => Number(x[0]) - Number(y[0])),
    [
      [food, 'T Food', 50],
      [fun, 'T Fun', 30],
    ],
  );
});

test('forecast: the bank accounts (account store) and recent spending lines', () => {
  const { stores, reports, txn, food, pay } = setup();
  assert.deepEqual(
    stores.accounts
      .getAccountsOfType('depository')
      .map((a) => [a.account_id, a.subtype, a.balance_current])
      .sort(),
    [
      ['chk', 'checking', 1500],
      ['sav', 'savings', 9000],
    ],
  );
  txn('edge', '2026-09-07', 10, food);
  txn('in', '2026-09-08', 20, food);
  txn('today', '2026-12-06', 30, food);
  txn('later', '2026-12-07', 40, food);
  txn('pay', '2026-11-01', -500, pay);
  assert.deepEqual(
    reports.forecast
      .getExpenseLinesAfter('2026-09-07', '2026-12-06')
      .map((t) => [t.transaction_id, t.amount])
      .sort(),
    [
      ['in', 20],
      ['today', 30],
    ],
    'after the first day, up to and including the last, spending only',
  );
});

test('money in without a category: left out of forecast spending, and totalled for the budget', () => {
  const { reports, db, txn, food } = setup();
  const none = (db.prepare("SELECT id FROM categories WHERE name = 'Uncategorized'").get() as { id: number }).id;
  txn('deposit', '2026-12-01', -900, none);
  txn('shop', '2026-12-02', 40, none);
  txn('refund', '2026-12-03', -15, food);
  assert.deepEqual(
    reports.forecast
      .getExpenseLinesAfter('2026-11-30', '2026-12-31')
      .map((t) => t.transaction_id)
      .sort(),
    ['refund', 'shop'],
  );
  assert.equal(reports.budget.getUncategorizedMoneyIn('2026-12-01', '2026-12-31'), 900);
  assert.equal(reports.budget.getUncategorizedMoneyIn('2026-11-01', '2026-11-30'), 0);
});

test('alerts: lines with their category, large charges and spending lines', () => {
  const { reports, txn, split, food, fun, move } = setup();
  txn('a', '2026-11-03', 30, food);
  txn('b', '2026-11-20', 500, food, 'Big', { pending: 1 });
  split('b', food, 200, 'x');
  split('b', fun, 300, 'y');
  txn('c', '2026-11-21', 800, null, 'Uncategorized');
  txn('d', '2026-11-22', 900, move, 'To savings');
  txn('e', '2026-11-01', 700, food, 'Too old');
  assert.deepEqual(
    reports.alerts
      .getLineCategoriesBetween('2026-11-01', '2026-11-31')
      .map((t) => [t.transaction_id, t.category_id])
      .sort((x, y) => String(x).localeCompare(String(y))),
    [
      ['a', food],
      ['b', food],
      ['b', fun],
      ['c', null],
      ['d', move],
      ['e', food],
    ],
  );
  const large = reports.alerts.getLargeChargesSince(400, '2026-11-02');
  assert.deepEqual(
    large.map((t) => [t.transaction_id, t.amount, t.category, t.pending]).sort(),
    [
      ['b', 500, 'T Food', 1],
      ['c', 800, null, 0],
    ],
    'whole transactions, uncategorized ones too, never transfers',
  );
  const lines = reports.transactions.getExpenseLinesBetween('2026-11-02', '2026-11-30');
  assert.deepEqual(
    lines.map((t) => [t.transaction_id, t.amount, t.category, t.split_note, t.total_amount, t.name]).sort(),
    [
      ['a', 30, 'T Food', null, 30, 'Txn a'],
      ['b', 200, 'T Food', 'x', 500, 'Big'],
      ['b', 300, 'T Fun', 'y', 500, 'Big'],
    ],
  );
});

test('taxes: mortgages, investment accounts and holdings (stores), investment activity and tagged lines', () => {
  const { stores, reports, run, account, txn, split, food } = setup();
  account('loan', 'hand', 'House loan', 'loan', 'mortgage', 200000);
  account('loan2', 'bank', 'A lender loan', 'loan', 'mortgage', 100000);
  run("UPDATE accounts SET interest_rate = 6.5 WHERE account_id = 'loan'");
  run(
    "INSERT INTO mortgage_details (account_id, source, escrow_monthly, anchor_balance, anchor_date) VALUES ('loan', 'manual', 300, 210000, '2026-01-01')",
  );
  assert.deepEqual(
    reports.mortgage
      .getMortgagesWithDetailsByName()
      .map((m) => [m.account_id, m.item_kind, m.source, m.interest_rate, m.escrow_monthly]),
    [
      ['loan2', 'bank', null, null, null],
      ['loan', 'manual', 'manual', 6.5, 300],
    ],
    'by name, with details when there are some',
  );

  account('brk', 'bank', 'Brokerage', 'brokerage', 'brokerage', 1000);
  account('roth', 'bank', 'Roth', 'investment', 'roth', 2000);
  assert.deepEqual(
    stores.accounts
      .getAccountsOfType(INVESTMENT_ACCOUNT_TYPES)
      .map((a) => [a.account_id, a.name, a.subtype])
      .sort(),
    [
      ['brk', 'Brokerage', 'brokerage'],
      ['roth', 'Roth', 'roth'],
    ],
  );
  const inv = (id: string, account: string, date: string) =>
    run(
      `INSERT INTO investment_transactions (investment_transaction_id, account_id, date, name, type, subtype, amount)
      VALUES (?, ?, ?, 'x', 'cash', 'dividend', -1)`,
      id,
      account,
      date,
    );
  inv('i2', 'brk', '2026-03-01');
  inv('i1', 'roth', '2026-03-01');
  inv('i0', 'brk', '2026-01-01');
  assert.deepEqual(
    reports.taxes.getInvestmentActivityOldestFirst().map((t) => [t.investment_transaction_id, t.account_name]),
    [
      ['i0', 'Brokerage'],
      ['i1', 'Roth'],
      ['i2', 'Brokerage'],
    ],
    'oldest first, then by id',
  );
  run(
    "INSERT INTO holdings (account_id, security_id, quantity, cost_basis, institution_value) VALUES ('brk', 'voo', 3, 900, 1200)",
  );
  assert.deepEqual(
    stores.holdings
      .getAllHoldings()
      .map(({ account_id, security_id, quantity, cost_basis }) => ({ account_id, security_id, quantity, cost_basis })),
    [{ account_id: 'brk', security_id: 'voo', quantity: 3, cost_basis: 900 }],
  );

  txn('a', '2026-05-01', 40, food, 'Pharmacy');
  run("INSERT INTO tax_tags (transaction_id, tag) VALUES ('a', 'medical')");
  split('a', food, 15, 'medicine', 'medical');
  split('a', food, 25, 'snacks', 'none');
  txn('b', '2026-06-01', 100, food, 'Gift', { account_id: 'card' });
  run("INSERT INTO tax_tags (transaction_id, tag) VALUES ('b', 'charity')");
  txn('c', '2025-12-31', 10, food);
  const lines = reports.taxes.getTaggedLinesNewestFirst('2026-01-01', '2026-12-31');
  assert.deepEqual(
    lines.map((t) => [t.transaction_id, t.split_note, t.amount, t.total_amount, t.account_name, t.tax_tag]),
    [
      ['b', null, 100, 100, 'Card', 'charity'],
      ['a', 'medicine', 15, 40, 'Checking', 'medical'],
      ['a', 'snacks', 25, 40, 'Checking', 'none'],
    ],
    'newest first; a part keeps its own tag',
  );
});

test('ask: search with filters, breakdowns, accounts and goals', async () => {
  const { db, stores, reports, run, txn, split, food, fun, pay } = setup();
  txn('a', '2026-11-03', 30, food, 'TARGET 123', { merchant_name: 'Target' });
  txn('b', '2026-11-20', 50, food, 'Costco');
  split('b', food, 20, 'x');
  split('b', fun, 30, 'y');
  txn('c', '2026-10-05', 12, fun, 'Cinema');
  txn('d', '2026-11-30', -2000, pay, 'Payroll');
  const none = { from: null, to: null, text: null, category: null, minAmount: null, maxAmount: null };

  const all = reports.ask.getMatchingLinesNewestFirst(none, 25);
  assert.equal(all.n, 5, 'every line, split parts each');
  assert.equal(all.total, 30 + 20 + 30 + 12 - 2000);
  assert.deepEqual(
    all.rows.map((r) => [r.date, r.merchant, r.amount, r.category, r.account, r.part_of_split_totaling]),
    [
      ['2026-11-30', 'Payroll', -2000, 'T Pay', 'Checking', null],
      ['2026-11-20', 'Costco', 20, 'T Food', 'Checking', 50],
      ['2026-11-20', 'Costco', 30, 'T Fun', 'Checking', 50],
      ['2026-11-03', 'Target', 30, 'T Food', 'Checking', null],
      ['2026-10-05', 'Cinema', 12, 'T Fun', 'Checking', null],
    ],
  );
  const limited = reports.ask.getMatchingLinesNewestFirst(none, 2);
  assert.deepEqual([limited.n, limited.rows.length], [5, 2], 'the count ignores the limit');

  const filtered = reports.ask.getMatchingLinesNewestFirst(
    { from: '2026-11-01', to: '2026-11-25', text: null, category: 't food', minAmount: 10, maxAmount: 25 },
    25,
  );
  assert.deepEqual(
    filtered.rows.map((r) => [r.merchant, r.amount]),
    [['Costco', 20]],
  );
  const byText = reports.ask.getMatchingLinesNewestFirst({ ...none, text: 'targ' }, 25);
  assert.deepEqual(
    byText.rows.map((r) => r.description),
    ['TARGET 123'],
  );
  // The words can match the merchant alone.
  txn('m', '2025-01-01', 9, food, 'POS 4411', { merchant_name: 'Corner Bakery' });
  assert.deepEqual(
    reports.ask.getMatchingLinesNewestFirst({ ...none, text: 'bakery' }, 25).rows.map((r) => r.description),
    ['POS 4411'],
  );

  assert.deepEqual(plain(reports.ask.getSpendingBreakdown('category', '2026-10-01', '2026-11-30', null) ?? []), [
    { name: 'T Food', spent: 50, transactions: 2 },
    { name: 'T Fun', spent: 42, transactions: 2 },
  ]);
  assert.deepEqual(plain(reports.ask.getSpendingBreakdown('month', '2026-10-01', '2026-11-30', 'T FUN') ?? []), [
    { name: '2026-10', spent: 12, transactions: 1 },
    { name: '2026-11', spent: 30, transactions: 1 },
  ]);
  assert.deepEqual(plain(reports.ask.getSpendingBreakdown('merchant', '2026-11-01', '2026-11-30', null) ?? []), [
    { name: 'Costco', spent: 50, transactions: 1 },
    { name: 'Target', spent: 30, transactions: 1 },
  ]);
  assert.equal(reports.ask.getSpendingBreakdown('week', '2026-10-01', '2026-11-30', null), undefined);
  for (const name of ['constructor', '__proto__', 'toString']) {
    assert.equal(reports.ask.getSpendingBreakdown(name, '2026-10-01', '2026-11-30', null), undefined, name);
  }

  // Ask's overview sends the model only these fields of each account. A Claude that asks for
  // the overview once, then answers, sees what Ask sends.
  let overview = '';
  const claude: IClaudeClient = {
    async reply({ messages }) {
      const last = messages.at(-1) as { content: string | { content: string }[] };
      if (Array.isArray(last.content)) {
        overview = last.content[0].content;
        return { content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' };
      }
      return { content: [{ type: 'tool_use', id: 'o', name: 'get_overview', input: {} }], stop_reason: 'tool_use' };
    },
  };
  const { askService } = buildTestWiring(db, { claude }).services;
  assert.ok(askService, 'Ask is on with a Claude client');
  await askService.askQuestion('2026-11-30', 'Overview?');
  const { accounts } = JSON.parse(overview) as { accounts: Record<string, unknown>[] };
  for (const a of accounts) {
    assert.deepEqual(Object.keys(a), [
      'name',
      'type',
      'subtype',
      'balance',
      'interest_rate',
      'institution',
      'entered_by_hand',
    ]);
  }
  assert.deepEqual(
    accounts.map((a) => [a.institution, a.name, a.entered_by_hand]),
    [
      ['Bank', 'Card', 0],
      ['Bank', 'Checking', 0],
      ['Bank', 'Savings', 0],
    ],
  );
  run("INSERT INTO goals (name, target_amount, saved_amount, target_date) VALUES ('Trip', 4000, 800, '2027-06-01')");
  assert.deepEqual(
    stores.goals.getGoalsInDisplayOrder().map((g) => [g.name, g.target_amount, g.saved_amount, g.is_emergency_fund]),
    [
      ['Emergency fund', null, 0, 1],
      ['Trip', 4000, 800, 0],
    ],
  );
});

test('areas: the oldest transaction date and the expense category names', () => {
  const { stores, txn, food, fun } = setup();
  assert.equal(stores.transactions.getFirstTransactionDate(), null);
  txn('a', '2026-11-03', 30, food);
  txn('b', '2025-02-01', 30, food);
  assert.equal(stores.transactions.getFirstTransactionDate(), '2025-02-01');
  const names = stores.categories.getCategoryNamesInDisplayOrder('expense');
  assert.ok(names.some((c) => c.id === food && c.name === 'T Food'));
  assert.ok(!names.some((c) => c.name === 'T Pay' || c.name === 'T Move'), 'expense categories only');
  assert.deepEqual(
    names.filter((c) => c.id === food || c.id === fun).map((c) => c.name),
    ['T Food', 'T Fun'],
  );
});

test('funds: what each fund paid for, its spending lines, and fund spending per category', () => {
  const { reports, run, txn, split, food, fun } = setup();
  const fund = (name: string) => Number(run('INSERT INTO funds (name) VALUES (?)', name).lastInsertRowid);
  const car = fund('Car');
  const gifts = fund('Gifts');
  const other = fund('Other');
  txn('a', '2026-10-20', 100, food, 'Tires', { merchant_name: 'Tire Shop' });
  txn('b', '2026-11-05', 60, fun, 'Toy store');
  split('b', fun, 40, 'gift part');
  split('b', food, 20, 'snack part');
  txn('c', '2026-11-10', 25, food, 'Oil');
  txn('d', '2026-11-11', 999, food, 'No fund');
  run('UPDATE transactions SET fund_id = ? WHERE transaction_id IN (?, ?)', car, 'a', 'c');
  run("UPDATE transaction_splits SET fund_id = ? WHERE note = 'gift part'", gifts);

  assert.deepEqual(
    plain(reports.funds.getFundSpentTotals('2026-11-01')).sort((x, y) => x.fund_id - y.fund_id),
    [
      { fund_id: car, total: 125, n: 2, this_month: 25 },
      { fund_id: gifts, total: 40, n: 1, this_month: 40 },
    ],
  );
  assert.deepEqual(
    reports.funds
      .getFundSpendingNewestFirst([car, gifts], 10)
      .map((t) => [t.transaction_id, t.split_id === null, t.fund_id, t.amount, t.name, t.category, t.split_note]),
    [
      ['c', true, car, 25, 'Oil', 'T Food', null],
      ['b', false, gifts, 40, 'Toy store', 'T Fun', 'gift part'],
      ['a', true, car, 100, 'Tire Shop', 'T Food', null],
    ],
    'newest first, merchant over description',
  );
  assert.deepEqual(
    reports.funds.getFundSpendingNewestFirst([car, gifts], 1).map((t) => t.transaction_id),
    ['c'],
  );
  assert.deepEqual(reports.funds.getFundSpendingNewestFirst([other], 10), []);
  assert.deepEqual(
    plain(reports.funds.getFundSpendingByCategory('2026-11-01', '2026-11-30')).sort(
      (x, y) => (x.category_id ?? 0) - (y.category_id ?? 0),
    ),
    [
      { category_id: food, amount: 25 },
      { category_id: fun, amount: 40 },
    ],
  );
});

test('recurring: whole transactions from a day on, with their category', () => {
  const { reports, txn, split, food, fun } = setup();
  txn('old', '2024-01-01', 10, food);
  txn('a', '2026-01-01', 15.99, food, 'NETFLIX', { merchant_name: 'Netflix', pending: 1 });
  txn('b', '2026-02-01', 50, null);
  split('a', fun, 15.99, 'whole');
  assert.deepEqual(
    reports.recurring
      .getTransactionsSince('2025-06-01')
      .map((t) => [t.transaction_id, t.account_id, t.amount, t.merchant_name, t.pending, t.category, t.category_kind])
      .sort(),
    [
      ['a', 'chk', 15.99, 'Netflix', 1, 'T Food', 'expense'],
      ['b', 'chk', 50, null, 0, null, null],
    ],
    'whole transactions, not split parts',
  );
});

test('mortgage: posted money out of accounts other than loans, oldest first', () => {
  const { reports, account, txn } = setup();
  account('loan', 'bank', 'Home loan', 'loan', 'mortgage', 200000);
  txn('p2', '2026-11-01', 1800, null, 'ROCKET MORTGAGE');
  txn('p1', '2026-10-01', 1800, null, 'ROCKET MORTGAGE', { account_id: 'sav' });
  txn('pending', '2026-11-02', 1800, null, 'ROCKET', { pending: 1 });
  txn('refund', '2026-11-03', -50, null, 'Refund');
  txn('onloan', '2026-11-04', 1800, null, 'Payment', { account_id: 'loan' });
  txn('before', '2026-09-01', 1800, null, 'ROCKET MORTGAGE');
  assert.deepEqual(
    reports.mortgage.getPaymentCandidatesAfterOldestFirst('2026-09-01').map((t) => [t.transaction_id, t.account_name]),
    [
      ['p1', 'Savings'],
      ['p2', 'Checking'],
    ],
  );
});

test('home: homes with their details, and mortgages (account store)', () => {
  const { stores, reports, run, account } = setup();
  run("INSERT INTO items (item_id, access_token_enc, kind) VALUES ('m', '', 'manual')");
  account('h2', 'm', 'Lake house', 'other', 'property', 300000);
  account('h1', 'm', 'Home', 'other', 'property', 500000);
  account('car', 'm', 'Car', 'other', 'vehicle', 9000);
  account('loan', 'bank', 'Home loan', 'loan', 'mortgage', 200000);
  run(
    "INSERT INTO home_values (account_id, address, auto_update, mortgage_account_id, bedrooms) VALUES ('h1', '1 Main St', 1, 'loan', 3)",
  );
  const homes = reports.home.getHomesByName();
  assert.deepEqual(
    homes.map((h) => [h.account_id, h.balance_current, h.address, h.auto_update, h.mortgage_account_id, h.bedrooms]),
    [
      ['h1', 500000, '1 Main St', 1, 'loan', 3],
      ['h2', 300000, null, null, null, null],
    ],
    'property accounts only, by name',
  );
  assert.deepEqual(
    stores.accounts
      .getAccountsOfType('loan', 'mortgage')
      .map(({ account_id, name, balance_current }) => ({ account_id, name, balance_current })),
    [{ account_id: 'loan', name: 'Home loan', balance_current: 200000 }],
  );
});

// The bill calendar's and the rules' one-table reads are TransactionStore methods; they are
// tested here because this file's set-up makes the transactions and splits they need.
test('transaction store (bill calendar): whole transactions between two days', () => {
  const { stores, txn, split, food } = setup();
  txn('a', '2026-11-01', 10, food);
  txn('b', '2026-11-30', -20, food, 'x', { pending: 1 });
  txn('c', '2026-12-01', 30, food);
  split('a', food, 10, 'whole');
  assert.deepEqual(
    plain(stores.transactions.getTransactionsBetween('2026-11-01', '2026-11-30')).sort((x, y) =>
      x.date.localeCompare(y.date),
    ),
    [
      { transaction_id: 'a', date: '2026-11-01', amount: 10, pending: 0 },
      { transaction_id: 'b', date: '2026-11-30', amount: -20, pending: 1 },
    ],
  );
});

test('debt: cards and loans with a balance, by name', () => {
  const { reports, run, account } = setup();
  account('loan', 'hand', 'Mortgage', 'loan', 'mortgage', 200000);
  account('paid', 'bank', 'Paid off', 'credit', 'credit card', 0);
  account('none', 'bank', 'No balance', 'loan', 'student', null);
  run("UPDATE accounts SET interest_rate = 22.9, min_payment = 35 WHERE account_id = 'card'");
  run("INSERT INTO mortgage_details (account_id, maturity_date, escrow_monthly) VALUES ('loan', '2050-01-01', 300)");
  assert.deepEqual(
    reports.debt
      .getDebtsByName()
      .map((d) => [
        d.account_id,
        d.balance_current,
        d.interest_rate,
        d.min_payment,
        d.item_kind,
        d.institution_name,
        d.maturity_date,
        d.escrow_monthly,
      ]),
    [
      ['card', 400, 22.9, 35, 'bank', 'Bank', null, null],
      ['loan', 200000, null, null, 'manual', 'Manual', '2050-01-01', 300],
    ],
  );
});

test('investments: accounts, holdings, money in and out (investment activity store), recent activity', () => {
  const { stores, reports, run, account } = setup();
  account('ira', 'bank', 'IRA', 'investment', 'ira', 5000);
  account('brk', 'hand', 'Brokerage', 'brokerage', 'brokerage', 9000);
  assert.deepEqual(
    reports.investments.getInvestmentAccountsLargestFirst().map((a) => [a.account_id, a.institution_name, a.kind]),
    [
      ['brk', 'Manual', 'manual'],
      ['ira', 'Bank', 'bank'],
    ],
    'biggest balance first',
  );
  run("INSERT INTO holdings (account_id, security_id, ticker, institution_value) VALUES ('ira', 'voo', 'VOO', 4000)");
  run("INSERT INTO holdings (account_id, security_id, ticker, institution_value) VALUES ('chk', 'odd', 'ODD', 1)");
  assert.deepEqual(
    reports.investments
      .getInvestmentHoldings()
      .map((h) => [h.account_id, h.ticker, h.institution_value, h.account_name]),
    [['ira', 'VOO', 4000, 'IRA']],
    'investment accounts only',
  );
  assert.equal(stores.investmentActivity.getInvestmentCashTotal('dividends', '2026-01-01'), null);
  const inv = (id: string, date: string, type: string, subtype: string, amount: number) =>
    run(
      `INSERT INTO investment_transactions (investment_transaction_id, account_id, date, name, type, subtype, amount)
      VALUES (?, 'ira', ?, ?, ?, ?, ?)`,
      id,
      date,
      id,
      type,
      subtype,
      amount,
    );
  inv('div', '2026-03-01', 'cash', 'dividend', -12);
  inv('int', '2026-06-01', 'cash', 'interest', -3);
  inv('olddiv', '2025-06-01', 'cash', 'non-qualified dividend', -100);
  inv('dep', '2026-02-01', 'cash', 'deposit', -500);
  inv('out', '2026-04-01', 'cash', 'withdrawal', 200);
  inv('buy', '2026-05-01', 'buy', 'buy', 400);
  assert.equal(stores.investmentActivity.getInvestmentCashTotal('dividends', '2026-01-01'), 15);
  assert.equal(stores.investmentActivity.getInvestmentCashTotal('dividends', '2025-01-01'), 115);
  assert.equal(stores.investmentActivity.getInvestmentCashTotal('deposits', '2026-01-01'), 500);
  assert.equal(stores.investmentActivity.getInvestmentCashTotal('withdrawals', '2026-01-01'), 200);
  const recent = reports.investments.getRecentInvestmentActivity();
  assert.deepEqual(
    recent.map((t) => [t.id, t.account_name]),
    [
      ['int', 'IRA'],
      ['buy', 'IRA'],
      ['out', 'IRA'],
      ['div', 'IRA'],
      ['dep', 'IRA'],
      ['olddiv', 'IRA'],
    ],
  );
  for (let i = 0; i < 30; i++) inv(`x${String(i).padStart(2, '0')}`, '2026-07-01', 'buy', 'buy', 1);
  assert.equal(reports.investments.getRecentInvestmentActivity().length, 25);
});

test('transaction store and rules report: transactions not picked by hand, all of them, and the hand-picked ones', () => {
  const { stores, reports, run, txn, food } = setup();
  txn('a', '2026-11-01', 10, food, 'TARGET', { merchant_name: 'Target' });
  txn('b', '2026-11-02', 20, food, 'Costco');
  txn('c', '2026-11-03', 30, null, 'Unsorted');
  run("UPDATE transactions SET category_source = 'user' WHERE transaction_id = 'a'");
  run("UPDATE transactions SET category_source = 'rule' WHERE transaction_id = 'b'");
  assert.deepEqual(
    stores.transactions
      .getTransactionsWithoutHandPickedCategory()
      .map((t) => ({ date: t.date, amount: t.amount, name: t.name, merchant_name: t.merchant_name }))
      .sort((x, y) => x.amount - y.amount),
    [
      { date: '2026-11-02', amount: 20, name: 'Costco', merchant_name: null },
      { date: '2026-11-03', amount: 30, name: 'Unsorted', merchant_name: null },
    ],
  );
  assert.deepEqual(
    stores.transactions
      .getAllTransactions()
      .map((t) => [t.transaction_id, t.category_source])
      .sort(),
    [
      ['a', 'user'],
      ['b', 'rule'],
      ['c', null],
    ],
  );
  assert.deepEqual(plain(reports.rules.getHandPickedTransactionsWithCategoryName()), [
    { date: '2026-11-01', amount: 10, name: 'TARGET', merchant_name: 'Target', category_id: food, category: 'T Food' },
  ]);
});

test('activity: the transaction list with its filters', () => {
  const { reports, run, txn, split, food, fun } = setup();
  txn('a', '2026-11-01', 10, food, 'TARGET 1', { merchant_name: 'Target' });
  txn('b', '2026-11-02', 20, fun, 'Costco', { account_id: 'sav' });
  txn('c', '2026-11-03', 30, food, 'Mixed');
  split('c', fun, 30, 'all fun');
  txn('d', '2026-10-01', 40, null, 'Old');
  run("INSERT INTO tax_tags (transaction_id, tag) VALUES ('a', 'medical')");
  run("INSERT INTO receipts (transaction_id, mime, bytes, data) VALUES ('a', 'image/png', 1, x'00')");
  run("INSERT INTO receipts (transaction_id, mime, bytes, data) VALUES ('a', 'image/png', 1, x'00')");
  const ids = (filter: object, limit = 200) =>
    reports.activity.getActivityNewestFirst(filter, limit).map((t) => t.transaction_id);

  const all = reports.activity.getActivityNewestFirst({}, 200);
  assert.deepEqual(
    all.map((t) => [
      t.transaction_id,
      t.account_name,
      t.account_type,
      t.category,
      t.category_kind,
      t.tax_tag,
      t.receipt_count,
    ]),
    [
      ['c', 'Checking', 'depository', 'T Food', 'expense', null, 0],
      ['b', 'Savings', 'depository', 'T Fun', 'expense', null, 0],
      ['a', 'Checking', 'depository', 'T Food', 'expense', 'medical', 2],
      ['d', 'Checking', 'depository', null, null, null, 0],
    ],
    'newest first, whole transactions',
  );
  assert.deepEqual(ids({}, 2), ['c', 'b']);
  assert.deepEqual(ids({ from: '2026-11-02', to: '2026-11-02' }), ['b']);
  assert.deepEqual(ids({ accountId: 'sav' }), ['b']);
  assert.deepEqual(ids({ categoryId: fun }), ['c', 'b'], 'a split counts if one of its parts is in the category');
  assert.deepEqual(ids({ categoryId: food }), ['a'], "a split's own category doesn't count");
  assert.deepEqual(ids({ q: 'targ' }), ['a']);
  assert.deepEqual(
    ids({ from: '', to: '', accountId: '', categoryId: null, q: '' }),
    ['c', 'b', 'a', 'd'],
    'empty filters are left out',
  );
  txn('m', '2026-09-01', 9, food, 'POS 4411', { merchant_name: 'Corner Bakery' });
  assert.deepEqual(ids({ q: 'bakery' }), ['m'], 'the words can match the merchant alone');
  assert.deepEqual(ids({ q: 't food' }), ['a', 'm'], "a category's name, but not a split's own");
  assert.deepEqual(ids({ q: 't fun' }), ['c', 'b'], "a split's parts' categories");
  assert.deepEqual(ids({ q: 'uncateg' }), ['d'], 'none at all shows as Uncategorized');
  txn('n', '2026-08-01', -84.12, food, 'Refund');
  txn('o', '2026-08-02', 100, food, 'Shared');
  split('o', fun, 84.5, 'gift');
  split('o', food, 15.5, 'lunch');
  assert.deepEqual(ids({ q: '84' }), ['o', 'n'], 'whole dollars, whichever way the money went, or one part');
  assert.deepEqual(ids({ q: '$84.12' }), ['n']);
  assert.deepEqual(ids({ q: '84.5', categoryId: fun }), ['o'], 'with a filter too');
  assert.deepEqual(ids({ q: '8' }), []);
  txn('p', '2026-07-01', 1, food, '50% off_sale \\ x');
  for (const q of ['%', '_', '50%', '\\']) assert.deepEqual(ids({ q }), ['p'], 'only the character itself');
});
