// The tax helper: tagging, the year summary, investment gains and the CSV.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase, dataFor } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring } from '../wiring.ts';
import {
  autoTaxTag,
  realizedGains,
  taxSummary,
  taxCsv,
  setTaxTag,
  saveTaxSettings,
} from '../../src/domains/taxes/taxes.ts';
import { fakePlaid } from '../fakes.ts';

const TODAY = '2026-12-15';
const config = { appPasscode: 'test-pass', encryptionKey: randomBytes(32), plaidEnv: 'sandbox', timezone: 'UTC' };

function seed() {
  const db = openDatabase(':memory:');
  db.prepare(
    "INSERT INTO items (item_id, access_token_enc, institution_name, kind) VALUES ('bank', 'x', 'Bank', 'bank')",
  ).run();
  db.prepare(
    "INSERT INTO items (item_id, access_token_enc, institution_name, kind) VALUES ('rh', 'x', 'Robinhood', 'investments')",
  ).run();
  db.prepare(
    "INSERT INTO items (item_id, access_token_enc, institution_name, kind) VALUES ('manual', 'x', 'Manual', 'manual')",
  ).run();
  const acct = db.prepare(
    'INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current, interest_rate) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  acct.run('chk', 'bank', 'Checking', 'depository', 'checking', 5000, null);
  acct.run('brk', 'rh', 'Robinhood', 'investment', 'brokerage', 3000, null);
  acct.run('ira', 'rh', 'Roth IRA', 'investment', 'roth', 9000, null);
  acct.run('mtg', 'manual', 'Home loan', 'loan', 'mortgage', 300000, 6);
  db.prepare(
    `INSERT INTO mortgage_details (account_id, source, escrow_monthly, anchor_balance, anchor_date)
    VALUES ('mtg', 'manual', 400, 300000, '2026-06-15')`,
  ).run();

  const txn = db.prepare(`INSERT INTO transactions (transaction_id, account_id, date, name, merchant_name, amount,
    plaid_category_primary, plaid_category_detailed) VALUES (?, 'chk', ?, ?, ?, ?, ?, ?)`);
  txn.run(
    'don',
    '2026-03-02',
    'RED CROSS DONATION',
    'American Red Cross',
    100,
    'GOVERNMENT_AND_NON_PROFIT',
    'GOVERNMENT_AND_NON_PROFIT_DONATIONS',
  );
  txn.run('doc', '2026-04-10', 'DENVER HEALTH', null, 250, 'MEDICAL', 'MEDICAL_PRIMARY_CARE');
  txn.run('vet', '2026-04-11', 'VCA ANIMAL HOSP', null, 300, 'MEDICAL', 'MEDICAL_VETERINARY_SERVICES');
  txn.run(
    'irs',
    '2026-04-15',
    'IRS USATAXPYMT',
    null,
    1200,
    'GOVERNMENT_AND_NON_PROFIT',
    'GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT',
  );
  txn.run(
    'ptax',
    '2026-04-30',
    'ARAPAHOE COUNTY TREASURER PROPERTY TAX',
    null,
    3000,
    'GOVERNMENT_AND_NON_PROFIT',
    'GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT',
  );
  txn.run('refund', '2026-05-01', 'DENVER HEALTH REFUND', null, -50, 'MEDICAL', 'MEDICAL_PRIMARY_CARE');
  txn.run('int', '2026-05-31', 'INTEREST PAID', null, -4.2, 'INCOME', 'INCOME_INTEREST_EARNED');
  txn.run(
    'old',
    '2025-12-20',
    'RED CROSS DONATION',
    null,
    75,
    'GOVERNMENT_AND_NON_PROFIT',
    'GOVERNMENT_AND_NON_PROFIT_DONATIONS',
  );
  // Mortgage payments: two before the balance was entered, two after.
  for (const d of ['2026-05-01', '2026-06-01', '2026-07-01', '2026-08-01']) {
    txn.run(`mp-${d}`, d, 'ROCKET MORTGAGE PMT', null, 2200, 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_MORTGAGE_PAYMENT');
  }

  const inv =
    db.prepare(`INSERT INTO investment_transactions (investment_transaction_id, account_id, security_id, ticker, date, name,
    type, subtype, quantity, price, amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  inv.run('b1', 'brk', 'vti', 'VTI', '2024-01-10', 'Buy VTI', 'buy', 'buy', 10, 200, 2000);
  inv.run('b2', 'brk', 'vti', 'VTI', '2026-02-10', 'Buy VTI', 'buy', 'buy', 10, 250, 2500);
  inv.run('s1', 'brk', 'vti', 'VTI', '2026-09-01', 'Sell VTI', 'sell', 'sell', -15, 300, -4500);
  inv.run('d1', 'brk', 'vti', 'VTI', '2026-06-30', 'VTI dividend', 'cash', 'qualified dividend', 0, 0, -30);
  inv.run('d2', 'brk', 'aapl', 'AAPL', '2026-08-15', 'AAPL dividend', 'cash', 'dividend', 0, 0, -12.5);
  inv.run('d3', 'ira', 'vxus', 'VXUS', '2026-06-30', 'VXUS dividend', 'cash', 'dividend', 0, 0, -99);
  inv.run('s2', 'ira', 'vxus', 'VXUS', '2026-07-01', 'Sell VXUS', 'sell', 'sell', -5, 60, -300);
  return db;
}

test('the app spots tax-related spending and leaves the rest alone', () => {
  const base = { amount: 50, pending: 0 };
  assert.equal(autoTaxTag({ ...base, plaid_category_detailed: 'GOVERNMENT_AND_NON_PROFIT_DONATIONS' }), 'charity');
  assert.equal(autoTaxTag({ ...base, name: 'TITHELY CHURCH' }), 'charity');
  assert.equal(
    autoTaxTag({ ...base, plaid_category_primary: 'MEDICAL', plaid_category_detailed: 'MEDICAL_DENTAL_CARE' }),
    'medical',
  );
  assert.equal(
    autoTaxTag({
      ...base,
      plaid_category_primary: 'MEDICAL',
      plaid_category_detailed: 'MEDICAL_PHARMACIES_AND_SUPPLEMENTS',
    }),
    null,
  );
  assert.equal(
    autoTaxTag({
      ...base,
      name: 'CO DEPT OF REVENUE',
      plaid_category_detailed: 'GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT',
    }),
    'state_local_tax',
  );
  assert.equal(autoTaxTag({ ...base, name: 'IRS USATAXPYMT' }), 'federal_tax');
  assert.equal(autoTaxTag({ ...base, name: 'Transfer to HealthEquity HSA' }), 'hsa');
  assert.equal(
    autoTaxTag({ ...base, amount: -50, plaid_category_detailed: 'GOVERNMENT_AND_NON_PROFIT_DONATIONS' }),
    null,
  );
  assert.equal(autoTaxTag({ ...base, name: 'Whole Foods' }), null);
});

test('FIFO gains split into long and short term, and use average cost for older shares', () => {
  const txns = [
    {
      investment_transaction_id: 'b1',
      account_id: 'a',
      security_id: 's',
      date: '2024-01-10',
      type: 'buy',
      quantity: 10,
      amount: 2000,
    },
    {
      investment_transaction_id: 'b2',
      account_id: 'a',
      security_id: 's',
      date: '2026-02-10',
      type: 'buy',
      quantity: 10,
      amount: 2500,
    },
    {
      investment_transaction_id: 's1',
      account_id: 'a',
      security_id: 's',
      date: '2026-09-01',
      type: 'sell',
      quantity: -15,
      amount: -4500,
    },
    // Shares bought before the history starts: average cost from holdings.
    {
      investment_transaction_id: 's2',
      account_id: 'a',
      security_id: 'old',
      date: '2026-10-01',
      type: 'sell',
      quantity: -2,
      amount: -100,
    },
    // No cost known at all.
    {
      investment_transaction_id: 's3',
      account_id: 'a',
      security_id: 'gone',
      date: '2026-10-02',
      type: 'sell',
      quantity: -1,
      amount: -40,
    },
  ];
  const holdings = [{ account_id: 'a', security_id: 'old', quantity: 4, cost_basis: 120 }];
  const [vti, old, gone] = realizedGains(txns, holdings, 2026);
  assert.equal(vti.proceeds, 4500);
  assert.equal(vti.cost_basis, 3250); // 10 × $200 + 5 × $250
  assert.equal(vti.gain, 1250);
  assert.equal(vti.long_term_gain, 1000); // 3000 − 2000
  assert.equal(vti.short_term_gain, 250); // 1500 − 1250
  assert.equal(vti.term, 'mixed');
  assert.equal(old.cost_basis, 60);
  assert.equal(old.gain, 40);
  assert.equal(old.term, 'unknown_term');
  assert.equal(gone.gain, null);
  assert.equal(gone.term, 'unknown');
});

test('the year summary adds up deductions, income and the standard deduction check', () => {
  const db = seed();
  const s = taxSummary(dataFor(db), 2026, TODAY);
  const d = s.deductions;
  assert.equal(d.charity.total, 100); // last year's donation isn't in 2026
  assert.equal(d.medical.total, 250); // not the vet, not the refund
  assert.equal(d.property_tax.total, 3000);
  assert.equal(s.paid.federal_tax.total, 1200);
  assert.equal(d.property_tax.escrow_paid, 1600); // 4 payments × $400

  // Two payments before the entered balance at 6% on $300k = $1,500 each,
  // then two walked forward from $300k.
  const interest = d.mortgage_interest.total;
  assert.ok(interest > 5990 && interest < 6000, `interest ${interest}`);
  assert.equal(d.mortgage_interest.mortgages[0].source, 'estimate');

  // The Roth IRA's dividend and sale don't count.
  assert.equal(s.income.dividends.total, 42.5);
  assert.equal(s.income.dividends.qualified, 30);
  assert.equal(s.income.sales.items.length, 1);
  assert.equal(s.income.sales.gain, 1250);
  assert.deepEqual(s.income.tax_advantaged_accounts, ['Roth IRA']);
  assert.equal(s.income.bank_interest.total, 4.2);

  assert.equal(s.comparison.standard, 16100);
  assert.equal(s.comparison.salt_paid, 3000);
  assert.equal(s.comparison.itemized, Math.round((interest + 3000 + 100) * 100) / 100);
  assert.equal(s.comparison.likely, 'standard');
  assert.equal(s.comparison.charity_without_itemizing, 1000);
});

test('your tags and numbers from your forms win over the app', () => {
  const db = seed();
  setTaxTag(dataFor(db), 'don', 'none');
  setTaxTag(dataFor(db), 'vet', 'medical');
  saveTaxSettings(dataFor(db), 2026, {
    filing_status: 'married_joint',
    mortgage_interest: 17000.4,
    property_tax: 3100,
  });
  let s = taxSummary(dataFor(db), 2026, TODAY);
  assert.equal(s.deductions.charity.total, 0);
  assert.equal(s.deductions.medical.total, 550);
  assert.equal(s.deductions.medical.items.find((t) => t.transaction_id === 'vet').source, 'you');
  assert.equal(s.deductions.mortgage_interest.total, 17000.4);
  assert.equal(s.deductions.property_tax.total, 3100);
  assert.equal(s.comparison.standard, 32200);
  assert.equal(s.comparison.charity_without_itemizing, 2000);

  setTaxTag(dataFor(db), 'don', null);
  saveTaxSettings(dataFor(db), 2026, { mortgage_interest: null });
  s = taxSummary(dataFor(db), 2026, TODAY);
  assert.equal(s.deductions.charity.total, 100);
  assert.equal(s.deductions.mortgage_interest.entered, null);
  assert.throws(() => setTaxTag(dataFor(db), 'don', 'yacht'), /Unknown tax tag/);
  assert.throws(() => saveTaxSettings(dataFor(db), 2026, { filing_status: 'nope' }), /filing status/);
});

test('a linked HSA counts its deposits once, not again from checking', () => {
  const db = seed();
  db.prepare(
    "INSERT INTO accounts (account_id, item_id, name, type, subtype) VALUES ('hsa', 'bank', 'HSA', 'depository', 'hsa')",
  ).run();
  const txn = db.prepare(
    `INSERT INTO transactions (transaction_id, account_id, date, name, amount) VALUES (?, ?, ?, ?, ?)`,
  );
  txn.run('hsa-out', 'chk', '2026-02-01', 'Transfer to HealthEquity HSA', 500);
  txn.run('hsa-in', 'hsa', '2026-02-02', 'Contribution', -500);
  const s = taxSummary(dataFor(db), 2026, TODAY);
  assert.equal(s.deductions.hsa.total, 500);
  assert.equal(s.deductions.hsa.count, 1);
});

test('the CSV has every section and is safe to open in a spreadsheet', () => {
  const db = seed();
  db.prepare(
    "INSERT INTO transactions (transaction_id, account_id, date, name, amount, plaid_category_detailed) VALUES ('evil', 'chk', '2026-01-05', '=HYPERLINK(\"x\") charity', 5, 'GOVERNMENT_AND_NON_PROFIT_DONATIONS')",
  ).run();
  const csv = taxCsv(taxSummary(dataFor(db), 2026, TODAY));
  const lines = csv.trim().split('\r\n');
  assert.equal(lines[0], 'Section,Date,Description,Account,Amount,Source,Notes');
  for (const section of [
    'Mortgage interest',
    'Property tax',
    'Donations',
    'Medical & dental',
    'Federal tax payments',
    'Dividends',
    'Investments sold',
    'Interest',
  ]) {
    assert.ok(
      lines.some((l) => l.startsWith(`${section},`) || l.startsWith(`"${section}`)),
      section,
    );
  }
  assert.ok(csv.includes(`"'=HYPERLINK(""x"") charity"`));
  assert.ok(!csv.includes(',=HYPERLINK'));
});

test('tax routes: summary, tagging, settings and export', async () => {
  const db = seed();
  const app = createApp({
    ...buildTestWiring(db),
    plaid: fakePlaid(),
    config,
    now: () => new Date(`${TODAY}T12:00:00Z`),
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = (path, init = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: { Authorization: 'Passcode test-pass', 'Content-Type': 'application/json', ...init.headers },
    });
  try {
    let res = await call('/taxes');
    assert.equal(res.status, 200);
    assert.equal((await res.json()).year, 2026);

    res = await call('/transactions/doc/tax', { method: 'PUT', body: JSON.stringify({ tag: 'none' }) });
    assert.equal(res.status, 200);
    res = await call('/transactions?from=2026-04-01&to=2026-04-30');
    const doc = (await res.json()).find((t) => t.transaction_id === 'doc');
    assert.equal(doc.tax_tag, null);
    assert.equal(doc.tax_tag_set, 'none');
    assert.equal((await call('/transactions/nope/tax', { method: 'PUT', body: '{"tag":"medical"}' })).status, 404);
    assert.equal((await call('/transactions/doc/tax', { method: 'PUT', body: '{"tag":"boat"}' })).status, 400);

    res = await call('/taxes/2026', { method: 'PUT', body: JSON.stringify({ property_tax: 2999 }) });
    assert.equal((await res.json()).deductions.property_tax.total, 2999);
    assert.equal((await call('/taxes/2026', { method: 'PUT', body: '{"property_tax":-5}' })).status, 400);

    res = await call('/taxes/2026/export.csv');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/csv/);
    assert.match(res.headers.get('content-disposition'), /taxes-2026\.csv/);
    assert.match(await res.text(), /^Section,Date/);
    assert.equal((await fetch(`${base}/taxes`)).status, 401);
  } finally {
    server.close();
  }
});
