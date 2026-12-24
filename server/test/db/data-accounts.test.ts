import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { isSqliteTime } from '../../src/utils/dates.ts';
import { buildStores, OWNER_ID } from '../wiring.ts';
import type { SyncedAccount, NewManualAccount } from '../../src/db/types/account.ts';
import type { NewLink } from '../../src/db/types/link.ts';

function setup() {
  const db = openDatabase(':memory:');
  const stores = buildStores(db);
  const one = (sql: string, ...args: (string | number)[]) => {
    const found = db.prepare(sql).get(...args);
    return found ? { ...found } : found;
  };
  const count = (sql: string, ...args: (string | number)[]) => db.prepare(sql).get(...args)?.n as number;
  return { db, ...stores, one, count };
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

const newLink = (
  itemId: string,
  accessTokenEnc: string,
  institutionId: string | null,
  institutionName: string,
  kind: NewLink['kind'],
): NewLink => ({
  item_id: itemId,
  access_token_enc: accessTokenEnc,
  institution_id: institutionId,
  institution_name: institutionName,
  kind,
  linked_by: null,
});

const manualFields = (over: Partial<NewManualAccount> = {}): NewManualAccount => ({
  name: 'Car loan',
  type: 'loan',
  subtype: 'auto loan',
  balance_current: 11200,
  balance_available: null,
  interest_rate: 6.9,
  min_payment: 385,
  note: null,
  added_by: null,
  person_id: null,
  private_from: null,
  ...over,
});

test('link: save stores the token as given, relinking replaces only the token, list and remove', () => {
  const { links, accounts, count } = setup();
  links.upsertLink(newLink('item-1', 'iv.tag.secret', 'ins_1', 'First Bank', 'bank'));
  const saved = links.getLinkById('item-1');
  assert.ok(saved);
  assert.deepEqual(
    [saved.access_token_enc, saved.institution_id, saved.institution_name, saved.kind, saved.cursor],
    ['iv.tag.secret', 'ins_1', 'First Bank', 'bank', null],
  );
  links.upsertLink(newLink('item-1', 'iv.tag.new', 'ins_other', 'Other name', 'investments'));
  const relinked = links.getLinkById('item-1');
  assert.ok(relinked);
  assert.deepEqual(
    [relinked.access_token_enc, relinked.institution_id, relinked.institution_name, relinked.kind],
    ['iv.tag.new', 'ins_1', 'First Bank', 'bank'],
  );
  assert.equal(links.getLinkById('nope'), undefined);

  links.insertManualLinkIfMissing('manual');
  links.upsertLink(newLink('item-2', 'x', null, 'Second Bank', 'liabilities'));
  assert.deepEqual(
    links.getBankLinksOldestFirst(OWNER_ID).map((i) => i.item_id),
    ['item-1', 'item-2'],
    'the manual item is not a connection',
  );
  assert.deepEqual(Object.keys(links.getBankLinksOldestFirst(OWNER_ID)[0]).sort(), [
    'created_at',
    'institution_name',
    'item_id',
    'kind',
    'last_error',
    'last_synced_at',
    'linked_by',
    'provider',
  ]);

  accounts.upsertSyncedAccount('item-1', plaidAccount());
  links.deleteLink('item-1');
  assert.equal(links.getLinkById('item-1'), undefined);
  assert.equal(count('SELECT COUNT(*) AS n FROM accounts'), 0, 'its accounts go with it');
});

test('sync: accounts upsert keeps what you typed in, cursor, errors and the connections to sync', () => {
  const { db, links, accounts, one } = setup();
  links.upsertLink(newLink('item-1', 'enc', null, 'Bank', 'bank'));
  links.upsertLink(newLink('no-token', '', null, 'Made up', 'bank'));
  links.insertManualLinkIfMissing('manual');
  assert.deepEqual(
    links.getSyncableLinks().map((i) => i.item_id),
    ['item-1'],
  );

  accounts.upsertSyncedAccount('item-1', plaidAccount());
  db.prepare("UPDATE accounts SET interest_rate = 3, note = 'mine' WHERE account_id = 'acc-1'").run();
  accounts.upsertSyncedAccount('item-1', plaidAccount({ name: 'Renamed', balance_current: 250, mask: null }));
  assert.deepEqual(one('SELECT name, mask, balance_current, balance_available, interest_rate, note FROM accounts'), {
    name: 'Renamed',
    mask: null,
    balance_current: 250,
    balance_available: 90,
    interest_rate: 3,
    note: 'mine',
  });

  links.setLinkError('item-1', 'boom');
  assert.equal(links.getLinkById('item-1')?.last_error, 'boom');
  links.setLinkCursor('item-1', 'cursor-2');
  let item = links.getLinkById('item-1');
  assert.ok(item);
  assert.deepEqual([item.cursor, item.last_error, item.last_synced_at !== null], ['cursor-2', null, true]);

  links.setLinkError('item-1', 'again');
  db.prepare("UPDATE items SET last_synced_at = NULL WHERE item_id = 'item-1'").run();
  links.markLinkSynced('item-1');
  item = links.getLinkById('item-1');
  assert.ok(item);
  assert.deepEqual([item.cursor, item.last_error, item.last_synced_at !== null], ['cursor-2', null, true]);
});

test('sync: liabilities terms fill gaps only, a mortgage is marked and its details upserted', () => {
  const { links, accounts, mortgageDetails, one } = setup();
  links.upsertLink(newLink('item-1', 'enc', null, 'Lender', 'liabilities'));
  accounts.upsertSyncedAccount('item-1', plaidAccount({ account_id: 'loan', type: 'loan', subtype: 'other' }));
  assert.equal(accounts.hasAccount('loan'), true);
  assert.equal(accounts.hasAccount('nope'), false);

  accounts.setLenderTerms('loan', { interest_rate: 5.5, min_payment: 1650, next_payment_due: '2027-01-01' });
  accounts.setLenderTerms('loan', { interest_rate: null, min_payment: 1700, next_payment_due: null });
  assert.deepEqual(
    one("SELECT interest_rate, min_payment, next_payment_due, terms_source FROM accounts WHERE account_id = 'loan'"),
    { interest_rate: 5.5, min_payment: 1700, next_payment_due: '2027-01-01', terms_source: 'plaid' },
  );
  accounts.markAccountAsMortgage('loan');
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
  mortgageDetails.upsertLenderMortgageDetails(details);
  mortgageDetails.setMortgageEscrow('loan', 400);
  mortgageDetails.upsertLenderMortgageDetails({ ...details, escrow_balance: 2100, has_pmi: null });
  assert.deepEqual(
    one(
      "SELECT source, escrow_balance, escrow_monthly, has_pmi, maturity_date FROM mortgage_details WHERE account_id = 'loan'",
    ),
    { source: 'plaid', escrow_balance: 2100, escrow_monthly: 400, has_pmi: null, maturity_date: '2053-04-01' },
  );
});

test('investments: holdings replaced per account, activity upserted, lookups by connection', () => {
  const { links, accounts, holdings, investmentActivity, reports, one, count } = setup();
  links.upsertLink(newLink('broker', 'enc', null, 'Broker', 'investments'));
  links.upsertLink(newLink('other', 'enc', null, 'Other', 'investments'));
  accounts.upsertSyncedAccount('broker', plaidAccount({ account_id: 'inv', name: 'Brokerage', type: 'investment' }));
  accounts.upsertSyncedAccount('other', plaidAccount({ account_id: 'inv2', name: 'IRA', type: 'investment' }));
  assert.deepEqual(accounts.getAccountIdsForLink('broker'), ['inv']);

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
  holdings.insertHolding(holding);
  holdings.insertHolding({ ...holding, security_id: 'aapl', ticker: 'AAPL', institution_value: 2000 });
  holdings.insertHolding({ ...holding, account_id: 'inv2', security_id: 'btc', institution_value: 10 });
  assert.deepEqual(
    reports.accounts.getSharedHoldingsWithAccountNameLargestFirst().map((h) => [h.security_id, h.account_name]),
    [
      ['aapl', 'Brokerage'],
      ['voo', 'Brokerage'],
      ['btc', 'IRA'],
    ],
  );
  holdings.deleteHoldingsOfAccount('inv');
  assert.equal(count('SELECT COUNT(*) AS n FROM holdings'), 1, 'only that account is cleared');

  assert.equal(investmentActivity.hasActivityForAccounts(accounts.getAccountIdsForLink('broker')), false);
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
  investmentActivity.upsertInvestmentActivity(activity);
  investmentActivity.upsertInvestmentActivity({ ...activity, amount: 501, fees: 1 });
  assert.equal(investmentActivity.hasActivityForAccounts(accounts.getAccountIdsForLink('broker')), true);
  assert.equal(investmentActivity.hasActivityForAccounts(accounts.getAccountIdsForLink('other')), false);
  assert.deepEqual(one('SELECT COUNT(*) AS n, MAX(amount) AS amount, MAX(fees) AS fees FROM investment_transactions'), {
    n: 1,
    amount: 501,
    fees: 1,
  });
});

test('manual: add, show with mortgage and home details, change, delete only your own, debt terms', () => {
  const { links, accounts, mortgageDetails, homeValues, reports, one } = setup();
  links.insertManualLinkIfMissing('manual');
  links.insertManualLinkIfMissing('manual');
  assert.deepEqual(one("SELECT access_token_enc, institution_name, kind FROM items WHERE item_id = 'manual'"), {
    access_token_enc: '',
    institution_name: 'Added by you',
    kind: 'manual',
  });

  accounts.insertManualAccount(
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
  accounts.insertManualAccount('manual-loan', 'manual', manualFields());
  mortgageDetails.upsertMortgageAnchor('manual-loan', 11200, '2026-12-01');
  homeValues.upsertHomeDetails('manual-house', {
    address: '1 Main St',
    property_type: 'Condo',
    auto_update: 1,
    mortgage_account_id: null,
    bedrooms: 2,
    bathrooms: 1,
    square_footage: 900,
  });
  const loan = reports.accounts.getManualAccountById('manual-loan');
  assert.ok(loan);
  assert.deepEqual(
    [loan.name, loan.iso_currency_code, loan.interest_rate, loan.balance_as_of, loan.address],
    ['Car loan', 'USD', 6.9, '2026-12-01', null],
  );
  const house = reports.accounts.getManualAccountById('manual-house');
  assert.ok(house);
  assert.deepEqual(
    [house.address, house.property_type, house.auto_update, house.value_error],
    ['1 Main St', 'Condo', 1, null],
  );
  assert.deepEqual(
    reports.accounts.getManualAccountsByName(OWNER_ID).map((a) => a.name),
    ['Car loan', 'House'],
  );

  // A linked account isn't shown, changed or deleted as a manual one.
  links.upsertLink(newLink('item-1', 'enc', null, 'Bank', 'bank'));
  accounts.upsertSyncedAccount('item-1', plaidAccount());
  assert.equal(reports.accounts.getManualAccountById('acc-1'), undefined);
  assert.equal(accounts.deleteManualAccount('acc-1'), 0);
  assert.equal(accounts.hasAccount('acc-1'), true);

  accounts.updateManualAccount(
    'manual-loan',
    manualFields({ name: 'Truck loan', balance_current: 9000, note: 'paid extra' }),
  );
  assert.deepEqual(one("SELECT name, balance_current, note FROM accounts WHERE account_id = 'manual-loan'"), {
    name: 'Truck loan',
    balance_current: 9000,
    note: 'paid extra',
  });
  assert.equal(accounts.getAccountById('manual-loan')?.balance_current, 9000);
  assert.equal(mortgageDetails.getMortgageDetails('manual-loan')?.anchor_date, '2026-12-01');
  mortgageDetails.deleteMortgageDetails('manual-loan');
  assert.equal(mortgageDetails.getMortgageDetails('manual-loan'), undefined);

  accounts.setDebtTerms('acc-1', 19.99, 25);
  const linked = accounts.getAccountById('acc-1');
  assert.ok(linked);
  assert.deepEqual([linked.interest_rate, linked.min_payment], [19.99, 25]);
  assert.equal(accounts.getAccountById('nope'), undefined);

  assert.equal(accounts.countSharedAccounts(), 3);
  assert.deepEqual(
    accounts
      .getSharedAccounts()
      .map(({ type, subtype, balance_current }) => ({ type, subtype, balance_current }))
      .sort((a, b) => (a.balance_current ?? 0) - (b.balance_current ?? 0)),
    [
      { type: 'depository', subtype: 'checking', balance_current: 100 },
      { type: 'loan', subtype: 'auto loan', balance_current: 9000 },
      { type: 'other', subtype: 'property', balance_current: 400000 },
    ],
  );
  assert.deepEqual(
    reports.accounts
      .getAccountsWithLinksByInstitution(OWNER_ID)
      .map((a) => [a.account_id, a.institution_name, a.manual]),
    [
      ['manual-house', 'Added by you', 1],
      ['manual-loan', 'Added by you', 1],
      ['acc-1', 'Bank', 0],
    ],
  );

  assert.equal(accounts.deleteManualAccount('manual-house'), 1);
  assert.equal(homeValues.getHomeValue('manual-house'), undefined, 'its home details go with it');
});

test('mortgage: manual details, the list, payoff plans and estimated balances', () => {
  const { links, accounts, mortgageDetails, mortgagePlans, reports, one } = setup();
  links.insertManualLinkIfMissing('manual');
  accounts.insertManualAccount(
    'm1',
    'manual',
    manualFields({ name: 'Home loan', subtype: 'mortgage', balance_current: 200000 }),
  );
  accounts.insertManualAccount('car', 'manual', manualFields());
  links.upsertLink(newLink('lender', 'enc', null, 'Lender', 'liabilities'));
  accounts.upsertSyncedAccount(
    'lender',
    plaidAccount({ account_id: 'm2', name: 'Cabin loan', type: 'loan', subtype: 'mortgage', balance_current: 0 }),
  );

  mortgageDetails.insertManualMortgageDetailsIfMissing('m1');
  mortgageDetails.setMortgageEscrow('m1', 300);
  mortgageDetails.setMortgagePaymentMatch('m1', 'ROCKET');
  mortgageDetails.insertManualMortgageDetailsIfMissing('m1');
  mortgageDetails.upsertMortgageAnchor('m1', 199000, '2026-11-01');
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
  const list = reports.mortgage.getMortgagesWithDetailsByName(null);
  assert.deepEqual(
    list.map((m) => [m.account_id, m.item_kind, m.institution_name, m.escrow_monthly]),
    [
      ['m2', 'liabilities', 'Lender', null],
      ['m1', 'manual', 'Added by you', 300],
    ],
  );

  assert.deepEqual(
    accounts
      .getSharedAccountsOfType('loan', 'mortgage')
      .map((a) => a.account_id)
      .sort(),
    ['m1', 'm2'],
  );
  assert.deepEqual(
    accounts
      .getSharedAccountsOfType('loan')
      .map((a) => a.account_id)
      .sort(),
    ['car', 'm1', 'm2'],
  );
  assert.deepEqual(accounts.getSharedAccountsOfType(['depository', 'investment']), []);
  assert.equal(mortgagePlans.getMortgagePlan('m1'), undefined);
  mortgagePlans.upsertMortgagePlan('m1', { extra_monthly: 100, extra_annual: 1000, annual_month: 6, one_time: '[]' });
  mortgagePlans.upsertMortgagePlan('m1', {
    extra_monthly: 200,
    extra_annual: 1000,
    annual_month: 6,
    one_time: '[{"month":"2027-01","amount":500}]',
  });
  mortgagePlans.upsertMortgagePlan('m2', { extra_monthly: 50, extra_annual: 0, annual_month: 12, one_time: '[]' });
  const plan = mortgagePlans.getMortgagePlan('m1');
  assert.ok(plan);
  assert.deepEqual(
    [plan.extra_monthly, plan.extra_annual, plan.annual_month, plan.one_time],
    [200, 1000, 6, '[{"month":"2027-01","amount":500}]'],
  );
  assert.deepEqual(
    reports.mortgage.getActiveMortgagePlans().map((p) => [p.account_id, p.name, p.balance_current]),
    [['m1', 'Home loan', 200000]],
    'a paid-off mortgage has no plan to follow',
  );

  accounts.setAccountBalance('m1', 198500);
  assert.equal(accounts.getAccountById('m1')?.balance_current, 198500);
});

test('links: any at all, by id prefix, and removing by prefix with everything under them', () => {
  const { links, accounts, count } = setup();
  assert.equal(links.hasAnyLink(), false);
  links.insertManualLinkIfMissing('manual');
  assert.equal(links.hasAnyLink(), true, 'the manual connection counts');

  links.upsertLink(newLink('real', 'enc', null, 'Real', 'bank'));
  links.upsertLink(newLink('made-up-bank', '', null, 'Made up', 'bank'));
  links.upsertLink(newLink('made-up-lender', '', null, 'Made up', 'liabilities'));
  links.upsertLink(newLink('made_up', '', null, 'Underscore', 'bank'));
  accounts.upsertSyncedAccount('made-up-bank', plaidAccount({ account_id: 'card' }));
  accounts.upsertSyncedAccount('real', plaidAccount({ account_id: 'kept' }));
  assert.equal(links.hasLinkWithIdPrefix('made-'), true);
  assert.equal(links.hasLinkWithIdPrefix('nothing-'), false);
  // The prefix is matched as written: _ and % are not wildcards.
  assert.equal(links.hasLinkWithIdPrefix('made_'), true);
  assert.equal(links.hasLinkWithIdPrefix('mad%'), false);

  assert.throws(() => links.deleteLinksByIdPrefix(''), /needs a prefix/);
  assert.equal(links.deleteLinksByIdPrefix('made-'), 2);
  assert.equal(links.hasLinkWithIdPrefix('made-'), false);
  assert.deepEqual(
    [accounts.hasAccount('card'), accounts.hasAccount('kept')],
    [false, true],
    'the accounts under them go too',
  );
  assert.ok(links.getLinkById('made_up'), 'made_up does not start with made-');
  assert.equal(count('SELECT COUNT(*) AS n FROM items'), 3);
});

test('home: details saved and cleared, homes due a refresh, estimates and errors', () => {
  const { links, accounts, homeValues, reports, one } = setup();
  links.insertManualLinkIfMissing('manual');
  accounts.insertManualAccount('h1', 'manual', manualFields({ name: 'House', type: 'other', subtype: 'property' }));
  accounts.insertManualAccount('h2', 'manual', manualFields({ name: 'Cabin', type: 'other', subtype: 'property' }));
  const fields = {
    address: '1 Main St',
    property_type: 'Single Family',
    auto_update: 1,
    mortgage_account_id: null,
    bedrooms: 3,
    bathrooms: 2,
    square_footage: 1600,
  };
  homeValues.upsertHomeDetails('h1', fields);
  homeValues.upsertHomeDetails('h2', { ...fields, address: '', auto_update: 1 });
  assert.equal(homeValues.getHomeValue('nope'), undefined);

  homeValues.setHomeEstimate('h1', {
    estimate_low: 380000,
    estimate_high: 420000,
    estimated_at: '2026-12-01',
    last_attempt_at: '2026-12-01',
    rentcast_facts: '{"bedrooms":3}',
    comparables: 12,
  });
  let saved = homeValues.getHomeValue('h1');
  assert.ok(saved);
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
  homeValues.setHomeValueError('h1', '2026-12-02', 'no estimate');
  saved = homeValues.getHomeValue('h1');
  assert.ok(saved);
  assert.deepEqual(
    [saved.last_attempt_at, saved.last_error, saved.estimated_at],
    ['2026-12-02', 'no estimate', '2026-12-01'],
  );
  homeValues.setHomeEstimate('h1', {
    estimate_low: 381000,
    estimate_high: 421000,
    estimated_at: '2026-12-03',
    last_attempt_at: '2026-12-03',
    rentcast_facts: null,
    comparables: null,
  });
  assert.equal(homeValues.getHomeValue('h1')?.last_error, null, 'a good estimate clears the error');

  // Saving again keeps the estimate; clearing it forgets it.
  homeValues.upsertHomeDetails('h1', { ...fields, bedrooms: 4 });
  assert.deepEqual(
    [homeValues.getHomeValue('h1')?.bedrooms, homeValues.getHomeValue('h1')?.estimated_at],
    [4, '2026-12-03'],
  );
  homeValues.clearHomeEstimate('h1');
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
    reports.home.getHomesToRefresh().map((h) => [h.account_id, h.name]),
    [['h1', 'House']],
    'no address, nothing to look up',
  );
  homeValues.upsertHomeDetails('h1', { ...fields, auto_update: 0 });
  assert.deepEqual(reports.home.getHomesToRefresh(), []);

  homeValues.deleteHomeValue('h1');
  assert.equal(homeValues.getHomeValue('h1'), undefined);
});

test('home: the RentCast cap counts each request and stops at the limit, per month', () => {
  const { rentcastUsage, one } = setup();
  assert.equal(rentcastUsage.getRentcastRequestsUsed('2026-12'), 0);
  assert.equal(rentcastUsage.takeRentcastRequest('2026-12', 2), true);
  assert.equal(rentcastUsage.getRentcastRequestsUsed('2026-12'), 1);
  assert.equal(rentcastUsage.takeRentcastRequest('2026-12', 2), true);
  assert.equal(rentcastUsage.takeRentcastRequest('2026-12', 2), false, 'none left');
  assert.equal(rentcastUsage.takeRentcastRequest('2026-12', 2), false);
  assert.equal(rentcastUsage.getRentcastRequestsUsed('2026-12'), 2, 'a refused request is not counted');
  assert.equal(rentcastUsage.takeRentcastRequest('2026-12', 3), true, 'a higher limit allows more');
  assert.equal(rentcastUsage.getRentcastRequestsUsed('2026-12'), 3);
  assert.equal(rentcastUsage.takeRentcastRequest('2026-12', 1), false, 'a lower limit than used allows none');

  assert.equal(rentcastUsage.takeRentcastRequest('2027-01', 0), false, 'a limit of 0 allows none');
  assert.equal(one("SELECT requests FROM rentcast_usage WHERE month = '2027-01'"), undefined);
  assert.equal(rentcastUsage.takeRentcastRequest('2027-01', 2), true, 'a new month starts again');
  assert.equal(rentcastUsage.takeRentcastRequest('2027-02', NaN), false, 'a limit that is not a number allows none');
  assert.equal(rentcastUsage.takeRentcastRequest('2027-02', undefined as never), false);
  assert.deepEqual(one("SELECT requests FROM rentcast_usage WHERE month = '2027-01'"), { requests: 1 });
  assert.deepEqual(one("SELECT requests FROM rentcast_usage WHERE month = '2026-12'"), { requests: 3 });
});

// A named value left out of a write binds NULL without an error, so each write
// is read back whole.
test('named writes: every column a write names is stored', () => {
  const { links, accounts, holdings, investmentActivity, mortgageDetails, one } = setup();
  const without = (r: Record<string, unknown> | undefined, ...keys: string[]) => {
    assert.ok(r, 'the row is there');
    return Object.fromEntries(Object.entries(r).filter(([k]) => !keys.includes(k)));
  };

  links.upsertLink(newLink('item-1', 'enc', 'ins_1', 'Bank', 'bank'));
  accounts.upsertSyncedAccount(
    'item-1',
    plaidAccount({ balance_limit: 5000, iso_currency_code: 'CAD', official_name: 'Official' }),
  );
  assert.ok(isSqliteTime(one("SELECT added_at FROM accounts WHERE account_id = 'acc-1'")?.added_at));
  assert.deepEqual(without(one("SELECT * FROM accounts WHERE account_id = 'acc-1'"), 'updated_at', 'added_at'), {
    account_id: 'acc-1',
    item_id: 'item-1',
    name: 'Checking',
    official_name: 'Official',
    mask: '1234',
    type: 'depository',
    subtype: 'checking',
    balance_current: 100,
    balance_available: 90,
    balance_limit: 5000,
    iso_currency_code: 'CAD',
    interest_rate: null,
    min_payment: null,
    note: null,
    next_payment_due: null,
    terms_source: null,
    import_column_map: null,
    institution_name: null,
    person_id: null,
    added_by: null,
    private_from: null,
  });
  accounts.setImportColumnMap('acc-1', '{"date":0}');
  assert.equal(
    one("SELECT import_column_map FROM accounts WHERE account_id = 'acc-1'")?.import_column_map,
    '{"date":0}',
  );

  links.insertManualLinkIfMissing('manual');
  accounts.insertManualAccount('m', 'manual', manualFields());
  accounts.updateManualAccount(
    'm',
    manualFields({
      name: 'Card',
      type: 'credit',
      subtype: 'credit card',
      balance_current: 1,
      balance_available: 2,
      interest_rate: 3,
      min_payment: 4,
      note: 'n',
    }),
  );
  assert.deepEqual(
    one(
      "SELECT name, type, subtype, balance_current, balance_available, interest_rate, min_payment, note, iso_currency_code FROM accounts WHERE account_id = 'm'",
    ),
    {
      name: 'Card',
      type: 'credit',
      subtype: 'credit card',
      balance_current: 1,
      balance_available: 2,
      interest_rate: 3,
      min_payment: 4,
      note: 'n',
      iso_currency_code: 'USD',
    },
  );

  const holding = {
    account_id: 'acc-1',
    security_id: 'voo',
    ticker: 'VOO',
    name: 'Vanguard',
    security_type: 'etf',
    quantity: 2,
    institution_price: 500,
    institution_value: 1000,
    cost_basis: 900,
    iso_currency_code: 'USD',
  };
  holdings.insertHolding(holding);
  assert.deepEqual(without(one('SELECT * FROM holdings'), 'updated_at'), holding);
  assert.deepEqual(
    holdings.getSharedHoldings().map((h) => without({ ...h }, 'updated_at')),
    [holding],
  );

  const activity = {
    investment_transaction_id: 't1',
    account_id: 'acc-1',
    security_id: 'voo',
    ticker: 'VOO',
    date: '2026-11-03',
    name: 'Buy VOO',
    type: 'buy',
    subtype: 'buy',
    quantity: 1,
    price: 500,
    amount: 501,
    fees: 1,
    iso_currency_code: 'USD',
  };
  investmentActivity.upsertInvestmentActivity(activity);
  assert.deepEqual(without(one('SELECT * FROM investment_transactions'), 'updated_at'), {
    ...activity,
    stays_shared: 0,
  });

  const details = {
    account_id: 'acc-1',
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
    past_due_amount: 7,
    has_pmi: 1 as const,
  };
  mortgageDetails.upsertLenderMortgageDetails(details);
  assert.deepEqual(without({ ...mortgageDetails.getMortgageDetails('acc-1') }, 'updated_at'), {
    ...details,
    source: 'plaid',
    escrow_monthly: null,
    payment_match: null,
    anchor_balance: null,
    anchor_date: null,
  });
});
