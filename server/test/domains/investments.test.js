import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildTestWiring } from '../wiring.ts';

const investments = (db) => buildTestWiring(db).services.investmentService;

function setup() {
  const db = openDatabase(':memory:');
  db.prepare(
    "INSERT INTO items (item_id, access_token_enc, institution_name, kind) VALUES ('rh', 'x', 'Robinhood', 'investments')",
  ).run();
  db.prepare(
    "INSERT INTO items (item_id, access_token_enc, institution_name, kind) VALUES ('m', '', 'Added by you', 'manual')",
  ).run();
  db.prepare(
    "INSERT INTO items (item_id, access_token_enc, institution_name, kind) VALUES ('b', 'x', 'Bank', 'bank')",
  ).run();
  const acct = db.prepare(
    'INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current) VALUES (?, ?, ?, ?, ?, ?)',
  );
  acct.run('rh1', 'rh', 'Individual', 'investment', 'brokerage', 2100);
  acct.run('coin', 'm', 'Coinbase', 'investment', 'crypto', 500);
  acct.run('chk', 'b', 'Checking', 'depository', 'checking', 9999);
  const hold = db.prepare(`INSERT INTO holdings (account_id, security_id, ticker, name, security_type, quantity,
    institution_price, institution_value, cost_basis) VALUES ('rh1', ?, ?, ?, ?, ?, ?, ?, ?)`);
  hold.run('s1', 'AAPL', 'Apple', 'equity', 5, 200, 1000, 800);
  hold.run('s2', 'VOO', 'Vanguard S&P 500', 'etf', 2, 500, 1000, null); // Robinhood sometimes has no cost basis
  // 2100 balance - 2000 held = 100 uninvested cash.
  return db;
}

test('investment summary totals, gains and allocation', () => {
  const db = setup();
  const s = investments(db).getInvestmentSummary('2026-12-04');
  assert.equal(s.total, 2600); // checking isn't counted
  assert.equal(s.cost_basis, 800); // only holdings that have one
  assert.equal(s.gain, 200);
  assert.equal(s.gain_pct, 25);
  assert.deepEqual(
    s.allocation.map((a) => [a.id, a.value]),
    [
      ['stocks', 1000],
      ['etfs', 1000],
      ['crypto', 500],
      ['cash', 100],
    ],
  );
  assert.equal(Math.round(s.allocation.reduce((t, a) => t + a.pct, 0)), 100);
  const voo = s.holdings.find((h) => h.ticker === 'VOO');
  assert.equal(voo.gain, null);
  assert.equal(voo.weight_pct, 38.5);
  assert.deepEqual(
    s.accounts.map((a) => [a.name, a.value, a.gain]),
    [
      ['Individual', 2100, 200],
      ['Coinbase', 500, null],
    ],
  );
});

test('dividends and deposits come from investment activity', () => {
  const db = setup();
  const t =
    db.prepare(`INSERT INTO investment_transactions (investment_transaction_id, account_id, date, name, type, subtype, amount)
    VALUES (?, 'rh1', ?, ?, ?, ?, ?)`);
  t.run('d1', '2026-03-01', 'AAPL dividend', 'cash', 'dividend', -4);
  t.run('d2', '2025-12-20', 'AAPL dividend', 'cash', 'qualified dividend', -3); // last year, within 12 months
  t.run('d3', '2025-06-01', 'Old dividend', 'cash', 'dividend', -50); // too old
  t.run('dep', '2026-02-01', 'Deposit', 'cash', 'deposit', -300);
  t.run('buy', '2026-02-02', 'Buy AAPL', 'buy', 'buy', 300);
  const s = investments(db).getInvestmentSummary('2026-12-04');
  assert.equal(s.income.dividends_ytd, 4);
  assert.equal(s.income.dividends_12m, 7);
  assert.equal(s.income.deposits_12m, 300);
  assert.equal(s.activity[0].id, 'd1');
});

test('no investment accounts gives an empty summary', () => {
  const db = openDatabase(':memory:');
  const s = investments(db).getInvestmentSummary('2026-12-04');
  assert.equal(s.total, 0);
  assert.equal(s.gain_pct, null);
  assert.deepEqual(s.allocation, []);
  assert.deepEqual(investments(db).getInvestmentHistory('2026-06-01').points, []);
});
