// Mortgages that keep themselves current: Plaid Liabilities for linked
// lenders, and payment tracking for mortgages you add yourself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring } from '../wiring.ts';
import { encrypt } from '../../src/utils/crypto.ts';
import { principalAndInterest, rollForward } from '../../src/domains/accounts/mortgage-service.ts';
import { plaidClient } from '../../src/clients/plaid/plaid-client.ts';

const TODAY = '2026-12-15';
const round2 = (n) => Math.round(n * 100) / 100;
// The services over `db`; `plaid` answers like Plaid's own client, for syncs.
const servicesFor = (db, plaid = fakePlaid()) =>
  buildTestWiring(db, { plaid: plaidClient(plaid), config: { encryptionKey: config.encryptionKey } }).services;
const config = { appPasscode: 'test-pass', encryptionKey: randomBytes(32), plaidEnv: 'sandbox', timezone: 'UTC' };

const plaidError = (code) =>
  Object.assign(new Error(code), { response: { data: { error_code: code, error_message: code } } });

const MORTGAGE_ACCOUNT = {
  account_id: 'mtg1',
  name: 'Home Loan',
  mask: '7788',
  type: 'loan',
  subtype: 'mortgage',
  balances: { current: 312450.12, iso_currency_code: 'USD' },
};
const LIABILITIES = {
  credit: [
    {
      account_id: 'cc1',
      aprs: [
        { apr_type: 'cash_apr', apr_percentage: 29.99 },
        { apr_type: 'purchase_apr', apr_percentage: 22.49 },
      ],
      minimum_payment_amount: 40,
      next_payment_due_date: '2026-12-28',
    },
  ],
  mortgage: [
    {
      account_id: 'mtg1',
      interest_rate: { percentage: 6.125, type: 'fixed' },
      next_monthly_payment: 2450.55,
      next_payment_due_date: '2027-01-01',
      escrow_balance: 3100.2,
      maturity_date: '2054-06-01',
      origination_date: '2024-06-01',
      origination_principal_amount: 325000,
      ytd_interest_paid: 18000.5,
      ytd_principal_paid: 3400.25,
      last_payment_amount: 2450.55,
      last_payment_date: '2026-12-01',
      past_due_amount: 0,
      has_pmi: false,
      loan_type_description: 'conventional',
    },
  ],
  student: [],
};

function fakePlaid({ liabilities = () => ({ accounts: [MORTGAGE_ACCOUNT], liabilities: LIABILITIES }) } = {}) {
  const calls = {};
  return {
    calls,
    linkTokenCreate: async (req) => {
      calls.link = req;
      return { data: { link_token: 'link', expiration: 'x' } };
    },
    transactionsSync: async () => ({
      data: { added: [], modified: [], removed: [], has_more: false, next_cursor: 'c' },
    }),
    accountsGet: async () => ({
      data: {
        accounts: [
          {
            account_id: 'chk1',
            name: 'Checking',
            type: 'depository',
            subtype: 'checking',
            balances: { current: 5000 },
          },
          { account_id: 'cc1', name: 'Card', type: 'credit', subtype: 'credit card', balances: { current: 900 } },
        ],
      },
    }),
    liabilitiesGet: async () => {
      calls.liabilities = (calls.liabilities ?? 0) + 1;
      return { data: liabilities() };
    },
  };
}

function addItem(db, id, kind) {
  db.prepare('INSERT INTO items (item_id, access_token_enc, institution_name, kind) VALUES (?, ?, ?, ?)').run(
    id,
    encrypt('access', config.encryptionKey),
    id,
    kind,
  );
  return db.prepare('SELECT * FROM items WHERE item_id = ?').get(id);
}

async function start(plaid = fakePlaid(), today = TODAY) {
  const db = openDatabase(':memory:');
  const now = () => new Date(`${today}T12:00:00Z`);
  const app = createApp({
    ...buildTestWiring(db, { plaid: plaidClient(plaid), config, now }),
    getConfig: () => config,
    now,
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

let tn = 0;
function payment(db, date, name, amount, detailed = null, account = 'chk') {
  db.prepare(
    `INSERT INTO transactions (transaction_id, account_id, date, name, amount, plaid_category_detailed)
    VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(`p${++tn}`, account, date, name, amount, detailed);
}
function checking(db) {
  addItem(db, 'bank', 'bank');
  db.prepare(
    `INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current)
    VALUES ('chk', 'bank', 'Checking', 'depository', 'checking', 4000)`,
  ).run();
}

test('link tokens ask banks for liabilities when they have them, and lenders for liabilities only', async () => {
  const plaid = fakePlaid();
  const { server, call } = await start(plaid);
  try {
    await call('POST', '/api/link/token', { kind: 'bank' });
    assert.deepEqual(plaid.calls.link.products, ['transactions']);
    assert.deepEqual(plaid.calls.link.optional_products, ['liabilities']);
    await call('POST', '/api/link/token', { kind: 'liabilities' });
    assert.deepEqual(plaid.calls.link.products, ['liabilities']);
    assert.equal(plaid.calls.link.transactions, undefined);
    await call('POST', '/api/link/token', { kind: 'toString' });
    assert.deepEqual(plaid.calls.link.products, ['transactions']);
  } finally {
    server.close();
  }
});

test('a linked mortgage lender syncs balance, rate, payment, due date and escrow with no typing', async () => {
  const db = openDatabase(':memory:');
  const item = addItem(db, 'lender', 'liabilities');
  const result = await servicesFor(db).syncService.syncConnection(item, 'auto');
  assert.equal(result.error, undefined);
  assert.equal(result.liabilities.mortgage, 1);

  const a = db.prepare("SELECT * FROM accounts WHERE account_id = 'mtg1'").get();
  assert.equal(a.balance_current, 312450.12);
  assert.equal(a.interest_rate, 6.125);
  assert.equal(a.min_payment, 2450.55);
  assert.equal(a.next_payment_due, '2027-01-01');
  assert.equal(a.terms_source, 'plaid');

  const { mortgages } = servicesFor(db).mortgageService.getMortgageSummary(TODAY);
  assert.equal(mortgages.length, 1);
  const m = mortgages[0];
  assert.equal(m.source, 'plaid');
  assert.equal(m.rate_type, 'fixed');
  assert.equal(m.escrow_balance, 3100.2);
  assert.equal(m.paid_off_percent, 4);
  assert.deepEqual(m.last_payment, { amount: 2450.55, date: '2026-12-01' });
  // Principal and interest is the payment minus escrow, worked out from the payoff date.
  assert.ok(m.principal_and_interest > 1800 && m.principal_and_interest < 2450, m.principal_and_interest);

  // Counts against net worth, and the payoff plan uses principal and interest only.
  assert.equal(servicesFor(db).netWorthService.getCurrentNetWorth().liabilities, 312450.12);
  const debt = servicesFor(db)
    .debtService.getDebtPlan(TODAY)
    .debts.find((d) => d.account_id === 'mtg1');
  assert.equal(debt.plan_minimum, m.principal_and_interest);
  assert.equal(debt.excludes_escrow, true);
  assert.equal(debt.from_lender, true);

  // A second sync doesn't duplicate anything.
  await servicesFor(db).syncService.syncConnection(item, 'auto');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mortgage_details').get().n, 1);
});

test('a bank sync fills card APRs from liabilities, and still syncs when the bank has none', async () => {
  const db = openDatabase(':memory:');
  const item = addItem(db, 'bank', 'bank');
  db.prepare(
    "INSERT INTO accounts (account_id, item_id, name, type, subtype) VALUES ('cc1', 'bank', 'Card', 'credit', 'credit card')",
  ).run();
  db.prepare("UPDATE accounts SET interest_rate = 19.99 WHERE account_id = 'cc1'").run();
  const ok = await servicesFor(db).syncService.syncConnection(item, 'auto');
  assert.equal(ok.liabilities, true);
  const cc = db.prepare("SELECT * FROM accounts WHERE account_id = 'cc1'").get();
  assert.equal(cc.interest_rate, 22.49, 'purchase APR from the bank replaces the typed one');
  assert.equal(cc.min_payment, 40);
  assert.equal(cc.next_payment_due, '2026-12-28');

  for (const failure of [plaidError('PRODUCTS_NOT_SUPPORTED'), plaidError('SOMETHING_NEW'), new Error('network')]) {
    const res = await servicesFor(
      db,
      fakePlaid({
        liabilities: () => {
          throw failure;
        },
      }),
    ).syncService.syncConnection(item, 'auto');
    assert.equal(res.error, undefined, `bank sync survives ${failure.message}`);
  }
  // A lender link that can't give liabilities says why.
  const lender = addItem(db, 'lender', 'liabilities');
  const bad = await servicesFor(
    db,
    fakePlaid({
      liabilities: () => {
        throw plaidError('ITEM_LOGIN_REQUIRED');
      },
    }),
  ).syncService.syncConnection(lender, 'auto');
  assert.match(bad.error, /ITEM_LOGIN_REQUIRED/);
});

test('principal and interest, and rolling a balance forward through payments', () => {
  assert.equal(principalAndInterest(300000, 6, 360), 1798.65);
  assert.equal(principalAndInterest(1200, 0, 12), 100);
  assert.equal(principalAndInterest(0, 6, 360), null);
  const r = rollForward(300000, 6, 400, [{ amount: 2198.65 }, { amount: 2198.65 }]);
  // Month 1: 1500 interest, 400 escrow, 298.65 principal.
  assert.equal(r.applied[0].principal, 298.65);
  assert.equal(r.balance, round2(300000 - 298.65 - (1798.65 - (300000 - 298.65) * 0.005)));
  assert.equal(rollForward(1000, null, 0, [{ amount: 500 }]).balance, 1000, 'no rate, no guess');
});

test('a mortgage you add brings its own balance down as payments show up', async () => {
  const { db, server, call } = await start();
  try {
    checking(db);
    const created = await call('POST', '/api/manual-accounts', {
      name: 'House',
      kind: 'mortgage',
      balance: 300000,
      interest_rate: 6,
      min_payment: 2198.65,
      escrow_monthly: 400,
      payment_match: '',
    });
    assert.equal(created.status, 201);
    const id = created.body.account_id;
    assert.equal(created.body.balance_as_of, TODAY);
    assert.equal(created.body.escrow_monthly, 400);

    // Before the balance was entered: ignored. Groceries: ignored.
    payment(db, '2026-12-01', 'ROCKET MORTGAGE PMT', 2198.65);
    payment(db, '2026-12-20', 'KING SOOPERS', 120);
    // After: spotted by Plaid's category, or by the lender's name.
    payment(db, '2027-01-01', 'ONLINE PMT 8812', 2198.65, 'LOAN_PAYMENTS_MORTGAGE_PAYMENT');
    payment(db, '2027-02-01', 'ROCKET MORTGAGE PMT', 2198.65);
    servicesFor(db).mortgageService.updateManualMortgages();
    const expected = rollForward(300000, 6, 400, [{ amount: 2198.65 }, { amount: 2198.65 }]).balance;
    const after = () => db.prepare('SELECT balance_current FROM accounts WHERE account_id = ?').get(id).balance_current;
    assert.equal(after(), expected);
    servicesFor(db).mortgageService.updateManualMortgages();
    assert.equal(after(), expected, 'running again never counts a payment twice');

    const summary = (await call('GET', '/api/mortgages')).body;
    const m = summary.mortgages[0];
    assert.equal(m.source, 'manual');
    assert.equal(m.payments_since, 2);
    assert.equal(m.principal_and_interest, 1798.65);
    assert.deepEqual(m.last_payment, { amount: 2198.65, date: '2027-02-01' });
    assert.equal(m.recent_payments.length, 3);

    // Debt plan uses principal and interest, not the escrow part.
    assert.equal(
      servicesFor(db)
        .debtService.getDebtPlan(TODAY)
        .debts.find((d) => d.account_id === id).plan_minimum,
      1798.65,
    );

    // Editing only the note keeps the estimate; typing a new balance starts over from it.
    await call('PUT', `/api/manual-accounts/${id}`, { note: 'Rocket', balance: expected });
    assert.equal(after(), expected);
    const fixed = await call('PUT', `/api/manual-accounts/${id}`, { balance: 299000 });
    assert.equal(fixed.body.balance_as_of, TODAY);
    // (These test payments are dated after "today", so they still come off the new balance.)
    assert.equal(
      fixed.body.balance_current,
      rollForward(299000, 6, 400, [{ amount: 2198.65 }, { amount: 2198.65 }]).balance,
    );

    // Switching it to another kind of loan drops the mortgage tracking.
    await call('PUT', `/api/manual-accounts/${id}`, { kind: 'personal_loan' });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mortgage_details').get().n, 0);
    assert.equal(
      (await call('POST', '/api/manual-accounts', { name: 'x', kind: 'mortgage', balance: 1, escrow_monthly: -1 }))
        .status,
      400,
    );
  } finally {
    server.close();
  }
});

test('with two mortgages, "payment shows up as" decides which one a payment pays', async () => {
  const { db, server, call } = await start();
  try {
    checking(db);
    const home = (
      await call('POST', '/api/manual-accounts', {
        name: 'Home',
        kind: 'mortgage',
        balance: 200000,
        interest_rate: 6,
        payment_match: 'rocket',
      })
    ).body;
    const cabin = (
      await call('POST', '/api/manual-accounts', {
        name: 'Cabin',
        kind: 'mortgage',
        balance: 100000,
        interest_rate: 6,
        payment_match: 'mr cooper',
      })
    ).body;
    payment(db, '2027-01-01', 'ROCKET MORTGAGE PMT', 1500);
    payment(db, '2027-01-02', 'MR COOPER MTG', 900);
    servicesFor(db).mortgageService.updateManualMortgages();
    const bal = (id) => db.prepare('SELECT balance_current FROM accounts WHERE account_id = ?').get(id).balance_current;
    assert.equal(bal(home.account_id), rollForward(200000, 6, 0, [{ amount: 1500 }]).balance);
    assert.equal(bal(cabin.account_id), rollForward(100000, 6, 0, [{ amount: 900 }]).balance);
  } finally {
    server.close();
  }
});

test('mortgage payments with no mortgage set up are pointed out', async () => {
  const { db, server, call } = await start();
  try {
    checking(db);
    payment(db, '2026-12-01', 'MR COOPER MTG PMT', 1900);
    const s = (await call('GET', '/api/mortgages')).body;
    assert.equal(s.mortgages.length, 0);
    assert.deepEqual(s.unassigned_payments, [{ date: '2026-12-01', amount: 1900, name: 'MR COOPER MTG PMT' }]);
  } finally {
    server.close();
  }
});
