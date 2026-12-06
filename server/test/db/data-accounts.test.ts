import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, createData } from '../../src/db/index.ts';
import type { SyncedAccount, ManualAccountFields } from '../../src/db/data/accounts.ts';

function setup() {
  const db = openDatabase(':memory:');
  const data = createData(db);
  const one = (sql: string, ...args: (string | number)[]) => {
    const found = db.prepare(sql).get(...args);
    return found ? { ...found } : found;
  };
  const count = (sql: string, ...args: (string | number)[]) => db.prepare(sql).get(...args).n as number;
  return { db, accounts: data.accounts, home: data.home, one, count };
}

const plaidAccount = (over: Partial<SyncedAccount> = {}): SyncedAccount => ({
  account_id: 'acc-1',
  name: 'Checking',
  official_name: 'Everyday Checking',
  mask: '1234',
  type: 'depository',
  subtype: 'checking',
  balance_current: 100,
  balance_available: 90,
  balance_limit: null,
  iso_currency_code: 'USD',
  ...over,
});

const manualFields = (over: Partial<ManualAccountFields> = {}): ManualAccountFields => ({
  name: 'Car loan',
  type: 'loan',
  subtype: 'auto loan',
  balance_current: 11200,
  balance_available: null,
  interest_rate: 6.9,
  min_payment: 385,
  note: null,
  ...over,
});

test('link: save stores the token as given, relinking replaces only the token, list and remove', () => {
  const { accounts, count } = setup();
  accounts.link.save('item-1', 'iv.tag.secret', 'ins_1', 'First Bank', 'bank');
  const saved = accounts.read.item('item-1');
  assert.deepEqual(
    [saved.access_token_enc, saved.institution_id, saved.institution_name, saved.kind, saved.cursor],
    ['iv.tag.secret', 'ins_1', 'First Bank', 'bank', null],
  );
  accounts.link.save('item-1', 'iv.tag.new', 'ins_other', 'Other name', 'investments');
  const relinked = accounts.read.item('item-1');
  assert.deepEqual(
    [relinked.access_token_enc, relinked.institution_id, relinked.institution_name, relinked.kind],
    ['iv.tag.new', 'ins_1', 'First Bank', 'bank'],
  );
  assert.equal(accounts.read.item('nope'), undefined);

  accounts.manual.ensureItem('manual');
  accounts.link.save('item-2', 'x', null, 'Second Bank', 'liabilities');
  assert.deepEqual(
    accounts.link.list().map((i) => i.item_id),
    ['item-1', 'item-2'],
    'the manual item is not a connection',
  );
  assert.deepEqual(Object.keys(accounts.link.list()[0]).sort(), [
    'created_at',
    'institution_name',
    'item_id',
    'kind',
    'last_error',
    'last_synced_at',
  ]);

  accounts.sync.upsert(plaidAccount(), 'item-1');
  accounts.link.remove('item-1');
  assert.equal(accounts.read.item('item-1'), undefined);
  assert.equal(count('SELECT COUNT(*) AS n FROM accounts'), 0, 'its accounts go with it');
});

test('sync: accounts upsert keeps what you typed in, cursor, errors and the connections to sync', () => {
  const { db, accounts, one } = setup();
  accounts.link.save('item-1', 'enc', null, 'Bank', 'bank');
  accounts.link.save('demo-bank', 'enc', null, 'Demo', 'bank');
  accounts.manual.ensureItem('manual');
  assert.deepEqual(
    accounts.sync.syncable().map((i) => i.item_id),
    ['item-1'],
  );

  accounts.sync.upsert(plaidAccount(), 'item-1');
  db.prepare("UPDATE accounts SET interest_rate = 3, note = 'mine' WHERE account_id = 'acc-1'").run();
  accounts.sync.upsert(plaidAccount({ name: 'Renamed', balance_current: 250, mask: null }), 'item-1');
  assert.deepEqual(one('SELECT name, mask, balance_current, balance_available, interest_rate, note FROM accounts'), {
    name: 'Renamed',
    mask: null,
    balance_current: 250,
    balance_available: 90,
    interest_rate: 3,
    note: 'mine',
  });

  accounts.sync.setError('boom', 'item-1');
  assert.equal(accounts.read.item('item-1').last_error, 'boom');
  accounts.sync.saveCursor('cursor-2', 'item-1');
  let item = accounts.read.item('item-1');
  assert.deepEqual([item.cursor, item.last_error, item.last_synced_at !== null], ['cursor-2', null, true]);

  accounts.sync.setError('again', 'item-1');
  db.prepare("UPDATE items SET last_synced_at = NULL WHERE item_id = 'item-1'").run();
  accounts.sync.markSynced('item-1');
  item = accounts.read.item('item-1');
  assert.deepEqual([item.cursor, item.last_error, item.last_synced_at !== null], ['cursor-2', null, true]);
});

test('sync: liabilities terms fill gaps only, a mortgage is marked and its details upserted', () => {
  const { accounts, one } = setup();
  accounts.link.save('item-1', 'enc', null, 'Lender', 'liabilities');
  accounts.sync.upsert(plaidAccount({ account_id: 'loan', type: 'loan', subtype: 'other' }), 'item-1');
  assert.equal(accounts.read.exists('loan'), true);
  assert.equal(accounts.read.exists('nope'), false);

  accounts.sync.setTerms(5.5, 1650, '2027-01-01', 'loan');
  accounts.sync.setTerms(null, 1700, null, 'loan');
  assert.deepEqual(
    one("SELECT interest_rate, min_payment, next_payment_due, terms_source FROM accounts WHERE account_id = 'loan'"),
    { interest_rate: 5.5, min_payment: 1700, next_payment_due: '2027-01-01', terms_source: 'plaid' },
  );
  accounts.sync.markMortgage('loan');
  assert.deepEqual(one("SELECT type, subtype FROM accounts WHERE account_id = 'loan'"), {
    type: 'loan',
    subtype: 'mortgage',
  });

  const details = {
    account_id: 'loan',
    rate_type: 'fixed',
    loan_type: 'conventional',
    escrow_balance: 2000,
    maturity_date: '2053-04-01',
    origination_date: '2023-04-01',
    origination_principal: 255000,
    ytd_interest_paid: 100,
    ytd_principal_paid: 50,
    last_payment_amount: 1650,
    last_payment_date: '2026-12-01',
    past_due_amount: 0,
    has_pmi: 0 as const,
  };
  accounts.sync.saveMortgageDetails(details);
  accounts.mortgage.setEscrow(400, 'loan');
  accounts.sync.saveMortgageDetails({ ...details, escrow_balance: 2100, has_pmi: null });
  assert.deepEqual(
    one(
      "SELECT source, escrow_balance, escrow_monthly, has_pmi, maturity_date FROM mortgage_details WHERE account_id = 'loan'",
    ),
    { source: 'plaid', escrow_balance: 2100, escrow_monthly: 400, has_pmi: null, maturity_date: '2053-04-01' },
  );
});

test('investments: holdings replaced per account, activity upserted, lookups by connection', () => {
  const { accounts, one, count } = setup();
  accounts.link.save('broker', 'enc', null, 'Broker', 'investments');
  accounts.link.save('other', 'enc', null, 'Other', 'investments');
  accounts.sync.upsert(plaidAccount({ account_id: 'inv', name: 'Brokerage', type: 'investment' }), 'broker');
  accounts.sync.upsert(plaidAccount({ account_id: 'inv2', name: 'IRA', type: 'investment' }), 'other');
  assert.deepEqual(
    accounts.investments.accountIds('broker').map((a) => a.account_id),
    ['inv'],
  );

  const holding = {
    account_id: 'inv',
    security_id: 'voo',
    ticker: 'VOO',
    name: 'Vanguard',
    security_type: 'etf',
    quantity: 2,
    institution_price: 500,
    institution_value: 1000,
    cost_basis: null,
    iso_currency_code: 'USD',
  };
  accounts.investments.insertHolding(holding);
  accounts.investments.insertHolding({ ...holding, security_id: 'aapl', ticker: 'AAPL', institution_value: 2000 });
  accounts.investments.insertHolding({ ...holding, account_id: 'inv2', security_id: 'btc', institution_value: 10 });
  assert.deepEqual(
    accounts.read.holdings().map((h) => [h.security_id, h.account_name]),
    [
      ['aapl', 'Brokerage'],
      ['voo', 'Brokerage'],
      ['btc', 'IRA'],
    ],
  );
  accounts.investments.clearHoldings('inv');
  assert.equal(count('SELECT COUNT(*) AS n FROM holdings'), 1, 'only that account is cleared');

  assert.equal(accounts.investments.hasActivity('broker'), false);
  const activity = {
    investment_transaction_id: 't1',
    account_id: 'inv',
    security_id: 'voo',
    ticker: 'VOO',
    date: '2026-11-03',
    name: 'Buy VOO',
    type: 'buy',
    subtype: 'buy',
    quantity: 1,
    price: 500,
    amount: 500,
    fees: null,
    iso_currency_code: 'USD',
  };
  accounts.investments.upsertActivity(activity);
  accounts.investments.upsertActivity({ ...activity, amount: 501, fees: 1 });
  assert.equal(accounts.investments.hasActivity('broker'), true);
  assert.equal(accounts.investments.hasActivity('other'), false);
  assert.deepEqual(one('SELECT COUNT(*) AS n, MAX(amount) AS amount, MAX(fees) AS fees FROM investment_transactions'), {
    n: 1,
    amount: 501,
    fees: 1,
  });
});

test('manual: add, show with mortgage and home details, change, delete only your own, debt terms', () => {
  const { accounts, home, one } = setup();
  accounts.manual.ensureItem('manual');
  accounts.manual.ensureItem('manual');
  assert.deepEqual(one("SELECT access_token_enc, institution_name, kind FROM items WHERE item_id = 'manual'"), {
    access_token_enc: '',
    institution_name: 'Added by you',
    kind: 'manual',
  });

  accounts.manual.insert(
    'manual-house',
    'manual',
    manualFields({
      name: 'House',
      type: 'other',
      subtype: 'property',
      balance_current: 400000,
      interest_rate: null,
      min_payment: null,
    }),
  );
  accounts.manual.insert('manual-loan', 'manual', manualFields());
  accounts.mortgage.setAnchor('manual-loan', 11200, '2026-12-01');
  home.details.save('manual-house', {
    address: '1 Main St',
    property_type: 'Condo',
    auto_update: 1,
    mortgage_account_id: null,
    bedrooms: 2,
    bathrooms: 1,
    square_footage: 900,
  });
  const loan = accounts.manual.get('manual-loan');
  assert.deepEqual(
    [loan.name, loan.iso_currency_code, loan.interest_rate, loan.balance_as_of, loan.address],
    ['Car loan', 'USD', 6.9, '2026-12-01', null],
  );
  const house = accounts.manual.get('manual-house');
  assert.deepEqual(
    [house.address, house.property_type, house.auto_update, house.value_error],
    ['1 Main St', 'Condo', 1, null],
  );
  assert.deepEqual(
    accounts.manual.list().map((a) => a.name),
    ['Car loan', 'House'],
  );

  // A linked account isn't shown, changed or deleted as a manual one.
  accounts.link.save('item-1', 'enc', null, 'Bank', 'bank');
  accounts.sync.upsert(plaidAccount(), 'item-1');
  assert.equal(accounts.manual.get('acc-1'), undefined);
  assert.equal(accounts.manual.remove('acc-1'), 0);
  assert.equal(accounts.read.exists('acc-1'), true);

  accounts.manual.update(
    manualFields({ name: 'Truck loan', balance_current: 9000, note: 'paid extra' }),
    'manual-loan',
  );
  assert.deepEqual(one("SELECT name, balance_current, note FROM accounts WHERE account_id = 'manual-loan'"), {
    name: 'Truck loan',
    balance_current: 9000,
    note: 'paid extra',
  });
  assert.deepEqual({ ...accounts.manual.balance('manual-loan') }, { balance_current: 9000 });
  assert.deepEqual({ ...accounts.manual.anchor('manual-loan') }, { anchor_date: '2026-12-01' });
  accounts.manual.removeMortgageDetails('manual-loan');
  assert.equal(accounts.manual.anchor('manual-loan'), undefined);

  accounts.manual.setDebtTerms(19.99, 25, 'acc-1');
  const linked = accounts.read.byId('acc-1');
  assert.deepEqual([linked.interest_rate, linked.min_payment], [19.99, 25]);
  assert.equal(accounts.read.byId('nope'), undefined);

  assert.equal(accounts.read.count(), 3);
  assert.deepEqual(
    accounts.read
      .balances()
      .map((a) => ({ ...a }))
      .sort((a, b) => a.balance_current - b.balance_current),
    [
      { type: 'depository', subtype: 'checking', balance_current: 100 },
      { type: 'loan', subtype: 'auto loan', balance_current: 9000 },
      { type: 'other', subtype: 'property', balance_current: 400000 },
    ],
  );
  assert.deepEqual(
    accounts.read.all().map((a) => [a.account_id, a.institution_name, a.manual]),
    [
      ['manual-house', 'Added by you', 1],
      ['manual-loan', 'Added by you', 1],
      ['acc-1', 'Bank', 0],
    ],
  );

  assert.equal(accounts.manual.remove('manual-house'), 1);
  assert.equal(home.details.get('manual-house'), undefined, 'its home details go with it');
});

test('mortgage: manual details, the list, payoff plans and estimated balances', () => {
  const { accounts, one } = setup();
  accounts.manual.ensureItem('manual');
  accounts.manual.insert(
    'm1',
    'manual',
    manualFields({ name: 'Home loan', subtype: 'mortgage', balance_current: 200000 }),
  );
  accounts.manual.insert('car', 'manual', manualFields());
  accounts.link.save('lender', 'enc', null, 'Lender', 'liabilities');
  accounts.sync.upsert(
    plaidAccount({ account_id: 'm2', name: 'Cabin loan', type: 'loan', subtype: 'mortgage', balance_current: 0 }),
    'lender',
  );

  accounts.mortgage.ensureDetails('m1');
  accounts.mortgage.setEscrow(300, 'm1');
  accounts.mortgage.setPaymentMatch('ROCKET', 'm1');
  accounts.mortgage.ensureDetails('m1');
  accounts.mortgage.setAnchor('m1', 199000, '2026-11-01');
  assert.deepEqual(
    one(
      "SELECT source, escrow_monthly, payment_match, anchor_balance, anchor_date FROM mortgage_details WHERE account_id = 'm1'",
    ),
    {
      source: 'manual',
      escrow_monthly: 300,
      payment_match: 'ROCKET',
      anchor_balance: 199000,
      anchor_date: '2026-11-01',
    },
  );
  const list = accounts.mortgage.all();
  assert.deepEqual(
    list.map((m) => [m.account_id, m.item_kind, m.institution_name, m.escrow_monthly]),
    [
      ['m2', 'liabilities', 'Lender', null],
      ['m1', 'manual', 'Added by you', 300],
    ],
  );

  assert.equal(accounts.mortgage.isMortgage('m1'), true);
  assert.equal(accounts.mortgage.isMortgage('car'), false);
  assert.equal(accounts.mortgage.plan('m1'), undefined);
  accounts.mortgage.savePlan('m1', 100, 1000, 6, '[]');
  accounts.mortgage.savePlan('m1', 200, 1000, 6, '[{"month":"2027-01","amount":500}]');
  accounts.mortgage.savePlan('m2', 50, 0, 12, '[]');
  const plan = accounts.mortgage.plan('m1');
  assert.deepEqual(
    [plan.extra_monthly, plan.extra_annual, plan.annual_month, plan.one_time],
    [200, 1000, 6, '[{"month":"2027-01","amount":500}]'],
  );
  assert.deepEqual(
    accounts.mortgage.activePlans().map((p) => [p.account_id, p.name, p.balance_current]),
    [['m1', 'Home loan', 200000]],
    'a paid-off mortgage has no plan to follow',
  );

  accounts.estimates.setBalance(198500, 'm1');
  assert.equal(accounts.read.byId('m1').balance_current, 198500);
});

test('demo: connections, accounts, holdings and activity, then clearing them', () => {
  const { accounts, one, count } = setup();
  assert.equal(accounts.demo.anyItem(), false);
  accounts.link.save('real', 'enc', null, 'Real', 'bank');
  assert.equal(accounts.demo.anyItem(), true);
  assert.equal(accounts.demo.any(), false);

  accounts.demo.insertItem('demo-bank', 'enc', 'Demo Bank', 'bank');
  accounts.demo.insertItem('demo-lender', 'enc', 'Rocket Mortgage', 'liabilities');
  accounts.demo.insertItem('demo-brokerage', 'enc', 'Demo Brokerage', 'investments');
  accounts.demo.insertItem('demo-manual', '', 'Added by you', 'manual');
  assert.equal(accounts.demo.any(), true);
  accounts.demo.insertAccount('demo-credit', 'demo-bank', 'Card', '1177', 'credit', 'credit card', 2860.55, null);
  accounts.demo.insertAccount('demo-student', 'demo-bank', 'Student', '3310', 'loan', 'student', 18400, null);
  accounts.demo.insertAccount('demo-mortgage', 'demo-lender', 'Home Loan', '7788', 'loan', 'mortgage', 241870, null);
  accounts.demo.insertAccount('demo-invest', 'demo-brokerage', 'Investing', '0042', 'investment', 'brokerage', 1, null);
  accounts.demo.setCardRate();
  accounts.demo.setStudentLoanTerms();
  accounts.demo.setMortgageTerms('2027-01-01');
  accounts.demo.insertMortgageDetails('2026-12-01');
  accounts.demo.insertManual('demo-car', '2019 Civic', 'other', 'vehicle', 16500, null, null, null);
  accounts.demo.insertHolding('demo-voo', 'VOO', 'Vanguard', 'etf', 8, 552.4, 4419.2, 3900);
  accounts.demo.insertHolding('demo-cash', null, 'Cash', 'cash', 314, 1, 314.004, null);
  accounts.demo.matchBrokerageBalance();
  accounts.demo.insertActivity('demo-buy', 'demo-voo', 'VOO', '2026-11-03', 'Buy VOO', 'buy', 'buy', 0.45, 540, 243);

  assert.equal(accounts.read.byId('demo-credit').interest_rate, 24.99);
  assert.deepEqual(
    [accounts.read.byId('demo-student').interest_rate, accounts.read.byId('demo-student').min_payment],
    [5.5, 210],
  );
  assert.deepEqual(
    one(
      "SELECT interest_rate, min_payment, terms_source, next_payment_due FROM accounts WHERE account_id = 'demo-mortgage'",
    ),
    {
      interest_rate: 5.875,
      min_payment: 1650,
      terms_source: 'plaid',
      next_payment_due: '2027-01-01',
    },
  );
  assert.deepEqual(one("SELECT source, last_payment_date FROM mortgage_details WHERE account_id = 'demo-mortgage'"), {
    source: 'plaid',
    last_payment_date: '2026-12-01',
  });
  assert.equal(accounts.read.byId('demo-car').item_id, 'demo-manual');
  assert.equal(accounts.read.byId('demo-invest').balance_current, 4733.2, 'the holdings, rounded');
  assert.equal(count("SELECT COUNT(*) AS n FROM investment_transactions WHERE account_id = 'demo-invest'"), 1);

  accounts.demo.clear();
  assert.equal(accounts.demo.any(), false);
  assert.equal(count('SELECT COUNT(*) AS n FROM accounts'), 0);
  assert.equal(count('SELECT COUNT(*) AS n FROM holdings'), 0);
  assert.deepEqual(
    accounts.link.list().map((i) => i.item_id),
    ['real'],
  );
});

test('home: details saved and cleared, homes due a refresh, estimates and errors', () => {
  const { accounts, home, one } = setup();
  accounts.manual.ensureItem('manual');
  accounts.manual.insert('h1', 'manual', manualFields({ name: 'House', type: 'other', subtype: 'property' }));
  accounts.manual.insert('h2', 'manual', manualFields({ name: 'Cabin', type: 'other', subtype: 'property' }));
  const fields = {
    address: '1 Main St',
    property_type: 'Single Family',
    auto_update: 1,
    mortgage_account_id: null,
    bedrooms: 3,
    bathrooms: 2,
    square_footage: 1600,
  };
  home.details.save('h1', fields);
  home.details.save('h2', { ...fields, address: '', auto_update: 1 });
  assert.equal(home.details.get('nope'), undefined);

  home.refresh.saveEstimate(380000, 420000, '2026-12-01', '2026-12-01', '{"bedrooms":3}', 12, 'h1');
  let saved = home.details.get('h1');
  assert.deepEqual(
    [
      saved.estimate_low,
      saved.estimate_high,
      saved.estimated_at,
      saved.last_attempt_at,
      saved.rentcast_facts,
      saved.comparables,
    ],
    [380000, 420000, '2026-12-01', '2026-12-01', '{"bedrooms":3}', 12],
  );
  home.refresh.saveError('2026-12-02', 'no estimate', 'h1');
  saved = home.details.get('h1');
  assert.deepEqual(
    [saved.last_attempt_at, saved.last_error, saved.estimated_at],
    ['2026-12-02', 'no estimate', '2026-12-01'],
  );
  home.refresh.saveEstimate(381000, 421000, '2026-12-03', '2026-12-03', null, null, 'h1');
  assert.equal(home.details.get('h1').last_error, null, 'a good estimate clears the error');

  // Saving again keeps the estimate; clearing it forgets it.
  home.details.save('h1', { ...fields, bedrooms: 4 });
  assert.deepEqual([home.details.get('h1').bedrooms, home.details.get('h1').estimated_at], [4, '2026-12-03']);
  home.details.clearEstimate('h1');
  assert.deepEqual(
    one(
      "SELECT estimate_low, estimate_high, estimated_at, last_attempt_at, last_error, address FROM home_values WHERE account_id = 'h1'",
    ),
    {
      estimate_low: null,
      estimate_high: null,
      estimated_at: null,
      last_attempt_at: null,
      last_error: null,
      address: '1 Main St',
    },
  );

  assert.deepEqual(
    home.refresh.candidates().map((h) => [h.account_id, h.name]),
    [['h1', 'House']],
    'no address, nothing to look up',
  );
  home.details.save('h1', { ...fields, auto_update: 0 });
  assert.deepEqual(home.refresh.candidates(), []);

  home.details.remove('h1');
  assert.equal(home.details.get('h1'), undefined);
});

test('home: the RentCast cap counts each request and stops at the limit, per month', () => {
  const { home, one } = setup();
  assert.equal(home.rentcast.used('2026-12'), 0);
  assert.equal(home.rentcast.take('2026-12', 2), true);
  assert.equal(home.rentcast.used('2026-12'), 1);
  assert.equal(home.rentcast.take('2026-12', 2), true);
  assert.equal(home.rentcast.take('2026-12', 2), false, 'none left');
  assert.equal(home.rentcast.take('2026-12', 2), false);
  assert.equal(home.rentcast.used('2026-12'), 2, 'a refused request is not counted');
  assert.equal(home.rentcast.take('2026-12', 3), true, 'a higher limit allows more');
  assert.equal(home.rentcast.used('2026-12'), 3);
  assert.equal(home.rentcast.take('2026-12', 1), false, 'a lower limit than used allows none');

  assert.equal(home.rentcast.take('2027-01', 0), false, 'a limit of 0 allows none');
  assert.equal(one("SELECT requests FROM rentcast_usage WHERE month = '2027-01'"), undefined);
  assert.equal(home.rentcast.take('2027-01', 2), true, 'a new month starts again');
  assert.equal(home.rentcast.take('2027-02', NaN), false, 'a limit that is not a number allows none');
  assert.equal(home.rentcast.take('2027-02', undefined as never), false);
  assert.deepEqual(one("SELECT requests FROM rentcast_usage WHERE month = '2027-01'"), { requests: 1 });
  assert.deepEqual(one("SELECT requests FROM rentcast_usage WHERE month = '2026-12'"), { requests: 3 });
});

test('home: demo home', () => {
  const { accounts, home } = setup();
  accounts.demo.insertItem('demo-manual', '', 'Added by you', 'manual');
  accounts.demo.insertManual('demo-home', 'House', 'other', 'property', 418000, null, null, null);
  home.demo.insertHome('2026-11-24', '2026-11-24');
  home.demo.fillDetails('{"bedrooms":3}');
  const h = home.details.get('demo-home');
  assert.deepEqual(
    [
      h.address,
      h.auto_update,
      h.estimate_low,
      h.estimated_at,
      h.bedrooms,
      h.bathrooms,
      h.square_footage,
      h.comparables,
      h.rentcast_facts,
    ],
    ['123 Main St, Denver, CO 80202', 1, 389000, '2026-11-24', 4, 2.5, 2400, 15, '{"bedrooms":3}'],
  );
});
