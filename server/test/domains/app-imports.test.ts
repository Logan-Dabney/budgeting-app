// Importing other budgeting apps' exports (issue #139): YNAB, Mint and Actual, with their accounts,
// categories, splits and transfers. Made-up data only, in each app's own layout.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring } from '../wiring.ts';
import { ruleFields } from '../../src/domains/transactions/rule-service.ts';
import { parseCurrencyAmount, readAppExport, TRANSFER_KEY } from '../../src/domains/transactions/app-import-files.ts';
import { MAX_APP_IMPORT_ACCOUNT_ROWS } from '../../src/config/constants.ts';
import type { AppImportChoices, AppImportPreview, AppImportResult } from '../../../shared/types/imports.ts';

const YNAB_HEADER =
  '"Account","Flag","Date","Payee","Category Group/Category","Category Group","Category","Memo","Outflow","Inflow","Cleared"';
const ynab = (rows: string[]) => `\uFEFF${[YNAB_HEADER, ...rows].join('\r\n')}\r\n`;
const YNAB = ynab([
  '"Checking","","06/30/2024","King Soopers","Everyday: 🍲 Groceries","Everyday","🍲 Groceries","weekly shop",$84.23,$0.00,"Cleared"',
  '"Checking","","06/29/2024","Target","Everyday: Groceries","Everyday","Groceries","Split (1/3) milk",$20.00,$0.00,"Cleared"',
  '"Checking","","06/29/2024","Target","Fun: Gifts","Fun","Gifts","Split (2/3) for Sam",$30.00,$0.00,"Cleared"',
  '"Checking","","06/29/2024","Target","Fun: Hobby stuff","Fun","Hobby stuff","Split (3/3) ",$0.00,$0.00,"Cleared"',
  '"Checking","","06/28/2024","Transfer : Visa","","","","",$300.00,$0.00,"Cleared"',
  '"Visa","","06/28/2024","Transfer : Checking","","","","",$0.00,$300.00,"Cleared"',
  '"Checking","","06/27/2024","Transfer : Home Loan","Bills: Mortgage","Bills","Mortgage","",$1500.00,$0.00,"Cleared"',
  '"Checking","","06/15/2024","Acme","Inflow: Ready to Assign","Inflow","Ready to Assign","",$0.00,$2500.00,"Cleared"',
  '"Checking","","06/14/2024","Corner Shop","Fun: Gifts","Fun","Gifts","",$15.00,$0.00,"Cleared"',
  '"Checking","","06/13/2024","Mystery","","","","",$5.00,$0.00,"Cleared"',
  '"Checking","","06/01/2024","Starting Balance","Inflow: Ready to Assign","Inflow","Ready to Assign","",$0.00,$900.00,"Reconciled"',
  '"Old Savings","","06/02/2024","Interest","Inflow: Ready to Assign","Inflow","Ready to Assign","",$0.00,$1.10,"Cleared"',
]);

const MINT = `"Date","Description","Original Description","Amount","Transaction Type","Category","Account Name","Labels","Notes"
"6/22/2023","King Soopers","KING SOOPERS #12","60.00","debit","Groceries","Checking","",""
"6/23/2023","Acme Payroll","ACME PAYROLL","2500.00","credit","Paycheck","Checking","",""
"6/24/2023","Chipotle","CHIPOTLE 1","12.50","debit","Restaurants","Checking","","lunch with Sam"
"6/25/2023","Card payment","PAYMENT","100.00","debit","Credit Card Payment","Checking","",""
"6/26/2023","Work trip","HOTEL","400.00","debit","Hide from Budgets & Trends","Checking","",""
"6/27/2023","Odd","ODD","9.00","sideways","Groceries","Checking","",""
`;

const ACTUAL_HEADER = 'Account,Date,Payee,Notes,Category_Group,Category,Amount,Split_Amount,Cleared';
const actual = (rows: string[]) => `\uFEFF${[ACTUAL_HEADER, ...rows].join('\n')}\n`;
// Two splits on one day: the parts come after both totals, mixed up, as Actual writes them.
const ACTUAL = actual([
  'Checking,2024-06-23,Target,(SPLIT INTO 2) big shop,,,0,-80,Cleared',
  'Checking,2024-06-23,Costco,(SPLIT INTO 2) ,,,0,-50,Cleared',
  'Checking,2024-06-23,Costco,(SPLIT 1 OF 2) ,Usual,Groceries,-45,0,Cleared',
  'Checking,2024-06-23,Target,(SPLIT 1 OF 2) food,Usual,Groceries,-60,0,Cleared',
  'Checking,2024-06-23,Costco,(SPLIT 2 OF 2) ,Usual,Gifts,-5,0,Cleared',
  'Checking,2024-06-23,Target,(SPLIT 2 OF 2) ,Usual,Gifts,-20,0,Cleared',
  "Checking,2024-06-22,'=Odd name,'-a note,Usual,Groceries,-12.34,0,Not cleared",
  'Checking,2024-06-21,Visa,,,,-200,0,Cleared',
  'Visa,2024-06-21,Checking,,,,200,0,Cleared',
  'Checking,2024-06-01,Starting Balance,,Income,Starting Balances,1000,0,Reconciled',
  'Checking,2024-06-01,,Reconciliation balance adjustment,,,3,0,Reconciled',
]);

function setUp() {
  const db = openDatabase(':memory:');
  db.exec(`INSERT INTO items (item_id, access_token_enc, kind) VALUES ('manual', '', 'manual'), ('bank', 'x', 'bank');
    INSERT INTO accounts (account_id, item_id, name, type) VALUES
      ('chk', 'manual', 'Checking', 'depository'),
      ('visa', 'manual', 'VISA', 'credit'),
      ('loan', 'manual', 'Home Loan', 'loan');`);
  const wiring = buildTestWiring(db);
  const rows = (accountId: string) =>
    db
      .prepare(
        `SELECT t.transaction_id AS id, t.date, t.name, t.amount, t.hidden, t.import_source AS source,
           t.category_source AS picked, c.name AS category, n.note
         FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
         LEFT JOIN transaction_notes n ON n.transaction_id = t.transaction_id
         WHERE t.account_id = ? ORDER BY t.date DESC, t.amount DESC`,
      )
      .all(accountId) as {
      id: string;
      date: string;
      name: string;
      amount: number;
      hidden: number;
      source: string;
      picked: string | null;
      category: string | null;
      note: string | null;
    }[];
  const parts = (id: string) =>
    wiring.stores.reports.transactions
      .getSplitPartsInOrder(id)
      .map((p) => [p.category_id, p.amount, p.note] as [number, number, string | null]);
  const idOf = (name: string) => wiring.stores.categories.getCategoryByName(name)!.id;
  return { db, rows, parts, idOf, svc: wiring.services.appImportService, ...wiring };
}

const read = (text: string) => readAppExport(text, { dateOrder: null, isAccountName: () => false });

test('amounts with their currency written on them', () => {
  assert.equal(parseCurrencyAmount('$1,084.23'), 1084.23);
  assert.equal(parseCurrencyAmount('kr 30,00'), 30);
  assert.equal(parseCurrencyAmount('€1.234,44'), 1234.44);
  assert.equal(parseCurrencyAmount('84,23€'), 84.23);
  assert.equal(parseCurrencyAmount('C$210.45'), 210.45);
  assert.equal(parseCurrencyAmount('-$5.00'), -5);
  // Thirty thousand rupiah, or thirty dinars: never guessed.
  for (const s of ['Rp30.000', '(30.000)', '30.000-', '+30.000', '- 30.000'])
    assert.equal(parseCurrencyAmount(s), null);
  // A letter among the digits is a misprint, not a currency.
  for (const s of ['$1O.00', '1E5', '12.x4', '12.5O', '#VALUE!', '$']) assert.equal(parseCurrencyAmount(s), null);
  assert.equal(parseCurrencyAmount('1.234,50 kr'), 1234.5);
  assert.equal(parseCurrencyAmount('84,23kr'), 84.23);
  assert.equal(parseCurrencyAmount('1.234,50Kč'), 1234.5);
  assert.equal(parseCurrencyAmount('12.50O'), null);
  assert.equal(parseCurrencyAmount('CHF 12.50'), 12.5);
  assert.equal(parseCurrencyAmount('($5.00)'), -5);
});

test('a file from no app this knows is null, and the YNAB Plan file says which one to pick', () => {
  assert.equal(read('Date,Description,Amount\n01/05/2026,Coffee,-4.50\n'), null);
  assert.throws(
    () =>
      read(
        '"Month","Category Group/Category","Category Group","Category","Budgeted","Activity","Available"\n"Jun 2024","A: B","A","B",$1.00,$0.00,$1.00\n',
      ),
    /Plan file.*Register in its name/,
  );
});

test('YNAB: the preview matches accounts and categories, and saves nothing', () => {
  const { svc, rows, idOf } = setUp();
  const p = svc.previewAppImport(YNAB, null)!;
  assert.equal(p.app, 'ynab');
  assert.equal(p.dateOrder, 'mdy');
  assert.deepEqual(
    p.accounts.map((a) => [a.name, a.transactions, a.accountId]),
    [
      ['Checking', 7, 'chk'],
      ['Visa', 1, 'visa'],
      ['Old Savings', 1, null],
    ],
  );
  // Loans can't take transactions.
  assert.deepEqual(
    p.into.map((a) => a.accountId),
    ['chk', 'visa'],
  );
  assert.deepEqual(p.counts, { new: 8, duplicate: 0, linked: 0, unreadable: 0, skipped: 1 });
  const to = (name: string) => ({ to: 'category', categoryId: idOf(name) });
  assert.deepEqual(
    p.categories.map((c) => [c.key, c.transactions, c.kind, c.target]),
    [
      ['Fun: Gifts', 2, 'expense', { to: 'auto' }],
      [TRANSFER_KEY, 2, 'transfer', to('Transfers')],
      ['Everyday: 🍲 Groceries', 1, 'expense', to('Groceries')],
      ['Everyday: Groceries', 1, 'expense', to('Groceries')],
      ['Bills: Mortgage', 1, 'expense', to('Housing')],
      ['Inflow: Ready to Assign', 1, 'income', to('Income')],
    ],
  );
  assert.deepEqual(rows('chk'), []);
});

test('YNAB: the import keeps categories, splits, notes and transfers, and again adds nothing', () => {
  const { svc, rows, parts, idOf, services } = setUp();
  services.ruleService.addRule(ruleFields({ pattern: 'Target', category_id: idOf('Shopping') }, {}, ''), '2026-12-23');
  const done = svc.importAppTransactions(YNAB, {});
  assert.deepEqual([done.added, done.newCategories], [8, 0]);
  const chk = rows('chk');
  assert.deepEqual(
    chk.map((t) => [t.date, t.name, t.amount, t.category, t.picked, t.note]),
    [
      ['2024-06-30', 'King Soopers', 84.23, 'Groceries', 'user', 'weekly shop'],
      ['2024-06-29', 'Target', 50, 'Shopping', 'rule', null],
      ['2024-06-28', 'Transfer : Visa', 300, 'Transfers', 'user', null],
      ['2024-06-27', 'Transfer : Home Loan', 1500, 'Housing', 'user', null],
      ['2024-06-15', 'Acme', -2500, 'Income', 'user', null],
      ['2024-06-14', 'Corner Shop', 15, 'Uncategorized', 'plaid', null],
      ['2024-06-13', 'Mystery', 5, 'Uncategorized', 'plaid', null],
    ],
  );
  assert.ok(chk.every((t) => t.source === 'ynab' && t.hidden === 0));
  // The part with no match goes where the rule for the shop puts it; the $0 part is dropped.
  assert.deepEqual(parts(chk[1].id), [
    [idOf('Groceries'), 20, 'milk'],
    [idOf('Shopping'), 30, 'for Sam'],
  ]);
  assert.deepEqual(
    rows('visa').map((t) => [t.amount, t.category]),
    [[-300, 'Transfers']],
  );
  // The old app's categories stay through a re-sort, and suggest no rules.
  services.ruleService.categorizeAllTransactions();
  assert.equal(rows('chk')[0].category, 'Groceries');

  const again = svc.importAppTransactions(YNAB, {});
  assert.equal(again.added, 0);
  assert.equal(again.counts.duplicate, 8);
});

test('what you choose wins: accounts, new categories (one for each name) and where the rest go', () => {
  const { svc, rows, stores } = setUp();
  const file = ynab([
    '"Checking","","13/06/2024","A","Fun: Hobbies & Co","Fun","Hobbies & Co","",$5.00,$0.00,"Cleared"',
    '"Checking","","12/06/2024","B","Yearly: hobbies co","Yearly","hobbies co","",$6.00,$0.00,"Cleared"',
    '"Checking","","11/06/2024","C","Side: Tutoring","Side","Tutoring","",$0.00,$70.00,"Cleared"',
    '"Old","","11/06/2024","D","Fun: Hobbies & Co","Fun","Hobbies & Co","",$8.00,$0.00,"Cleared"',
  ]);
  const p = svc.previewAppImport(file, null)!;
  assert.equal(p.dateOrder, 'dmy');
  assert.equal(p.categories.find((c) => c.name === 'Tutoring')!.kind, 'income');
  const choices: AppImportChoices = {
    accounts: [{ name: 'Old', accountId: 'visa' }],
    categories: [
      ...p.categories.map((c) => ({ key: c.key, target: { to: 'new' as const, kind: c.kind } })),
      { key: 'Not in the file', target: { to: 'auto' as const } },
    ],
  };
  const done = svc.importAppTransactions(file, choices);
  assert.deepEqual([done.added, done.newCategories], [4, 2]);
  assert.equal(new Set([...rows('chk'), ...rows('visa')].map((t) => t.category)).size, 2);
  assert.equal(stores.categories.getCategoryByName('Tutoring')!.kind, 'income');
  // Next time the name matches.
  const next = svc.previewAppImport(file.replaceAll('/2024', '/2023'), null)!;
  assert.ok(next.categories.every((c) => c.target?.to === 'category'));
});

test('a split with a part missing, or an amount that cannot be read, is listed and never saved', () => {
  const { svc, rows } = setUp();
  const file = ynab([
    '"Checking","","06/29/2024","Target","A: Gifts","A","Gifts","Split (1/3) ",$20.00,$0.00,"Cleared"',
    '"Checking","","06/29/2024","Target","A: Gifts","A","Gifts","Split (2/3) ",$30.00,$0.00,"Cleared"',
    '"Checking","","06/28/2024","Shop","A: Gifts","A","Gifts","Split (2/2) ",$30.00,$0.00,"Cleared"',
    '"Checking","","06/27/2024","Shop","A: Gifts","A","Gifts","",Rp30.000,$0.00,"Cleared"',
    '"Checking","","06/26/2024","Fine","A: Gifts","A","Gifts","",$1.00,$0.00,"Cleared"',
    // Two alike, one after the other, stay two.
    ...[1, 2].flatMap(() => [
      '"Checking","","06/25/2024","Twin","A: Gifts","A","Gifts","Split (1/2) ",$1.00,$0.00,"Cleared"',
      '"Checking","","06/25/2024","Transfer : Visa","","","","Split (2/2) ",$2.00,$0.00,"Cleared"',
    ]),
  ]);
  const done = svc.importAppTransactions(file, null);
  assert.deepEqual(done.counts, { new: 3, duplicate: 0, linked: 0, unreadable: 3, skipped: 0 });
  assert.deepEqual(
    rows('chk').map((t) => [t.name, t.amount]),
    [
      ['Fine', 1],
      ['Twin', 3],
      ['Twin', 3],
    ],
  );
});

test('a split with over 20 parts is unreadable, and a long note is cut', () => {
  const { svc, rows } = setUp();
  const part = (n: number) =>
    `"Checking","","06/29/2024","Big","A: Gifts","A","Gifts","Split (${n}/21) ",$1.00,$0.00,"Cleared"`;
  const file = ynab([
    ...Array.from({ length: 21 }, (_, i) => part(i + 1)),
    `"Checking","","06/28/2024","Noted","","","","${'x'.repeat(900)}",$1.00,$0.00,"Cleared"`,
  ]);
  const done = svc.importAppTransactions(file, null);
  assert.deepEqual([done.added, done.counts.unreadable], [1, 1]);
  assert.equal(rows('chk')[0].note!.length, 500);
});

test('Mint: the type gives the sign, its common names match, and "hide" imports as hidden', () => {
  const { svc, rows } = setUp();
  const done = svc.importAppTransactions(MINT, null);
  assert.deepEqual([done.added, done.counts.unreadable], [5, 1]);
  assert.deepEqual(
    rows('chk').map((t) => [t.name, t.amount, t.category, t.hidden, t.note]),
    [
      ['Work trip', 400, 'Uncategorized', 1, null],
      ['Card payment', 100, 'Transfers', 0, null],
      ['Chipotle', 12.5, 'Dining Out', 0, 'lunch with Sam'],
      ['Acme Payroll', -2500, 'Income', 0, null],
      ['King Soopers', 60, 'Groceries', 0, null],
    ],
  );
});

test('Actual: splits are put together, transfers told by account name, starting balances left out', () => {
  const { svc, rows, parts, idOf } = setUp();
  const done = svc.importAppTransactions(ACTUAL, null);
  assert.deepEqual(done.counts, { new: 5, duplicate: 0, linked: 0, unreadable: 0, skipped: 2 });
  const chk = rows('chk');
  assert.deepEqual(
    chk.map((t) => [t.date, t.name, t.amount, t.note]),
    [
      ['2024-06-23', 'Target', 80, 'big shop'],
      ['2024-06-23', 'Costco', 50, null],
      ['2024-06-22', '=Odd name', 12.34, '-a note'],
      ['2024-06-21', 'Visa', 200, null],
    ],
  );
  assert.deepEqual(parts(chk[0].id), [
    [idOf('Groceries'), 60, 'food'],
    [idOf('Uncategorized'), 20, null],
  ]);
  assert.deepEqual(
    parts(chk[1].id).map((p) => p[1]),
    [45, 5],
  );
  assert.equal(chk[3].category, 'Transfers');
  // An export of one account: the other one's name is known from yours.
  const one = setUp();
  one.svc.importAppTransactions(
    actual(['Checking,2024-06-21,Visa,,,,-200,0,Cleared', 'Checking,2024-06-20,Home Loan,,,,-900,0,Cleared']),
    null,
  );
  assert.deepEqual(
    one.rows('chk').map((t) => t.category),
    ['Transfers', 'Transfers'],
  );
});

test("Actual: a split never takes the parts of another shop's split", () => {
  const { svc, rows, parts, idOf } = setUp();
  const file = actual([
    // One part of Target's is missing; Costco's adds up to the same.
    'Checking,2024-06-23,Target,(SPLIT INTO 2) ,,,0,-30,Cleared',
    'Checking,2024-06-23,Costco,(SPLIT INTO 2) ,,,0,-30,Cleared',
    'Checking,2024-06-23,Target,(SPLIT 1 OF 2) ,Usual,Groceries,-10,0,Cleared',
    'Checking,2024-06-23,Costco,(SPLIT 1 OF 2) ,Usual,Shopping,-15,0,Cleared',
    'Checking,2024-06-23,Costco,(SPLIT 2 OF 2) ,Usual,Health,-15,0,Cleared',
    // Part of this one went to another account, so its payee differs.
    'Checking,2024-06-20,Target,(SPLIT INTO 2) ,,,0,-30,Cleared',
    'Checking,2024-06-20,Costco,(SPLIT INTO 2) ,,,0,-30,Cleared',
    'Checking,2024-06-20,Target,(SPLIT 1 OF 2) ,Usual,Groceries,-10,0,Cleared',
    'Checking,2024-06-20,Costco,(SPLIT 1 OF 2) ,Usual,Groceries,-10,0,Cleared',
    'Checking,2024-06-20,Visa,(SPLIT 2 OF 2) ,,,-20,0,Cleared',
    'Checking,2024-06-20,Costco,(SPLIT 2 OF 2) ,Usual,Health,-20,0,Cleared',
  ]);
  const done = svc.importAppTransactions(file, null);
  assert.deepEqual([done.added, done.counts.unreadable], [3, 2]);
  const chk = rows('chk');
  assert.deepEqual(chk.map((t) => [t.date, t.name]).sort(), [
    ['2024-06-20', 'Costco'],
    ['2024-06-20', 'Target'],
    ['2024-06-23', 'Costco'],
  ]);
  const target = chk.find((t) => t.name === 'Target')!;
  assert.deepEqual(
    parts(target.id).map((p) => p.slice(0, 2)),
    [
      [idOf('Groceries'), 10],
      [idOf('Transfers'), 20],
    ],
  );
});

test('with Uncategorized renamed, a split part with nowhere to go stops the import and says so', () => {
  const { svc, db, rows, parts, idOf } = setUp();
  db.exec("UPDATE categories SET name = 'Misc' WHERE name = 'Uncategorized'");
  assert.throws(
    () => svc.importAppTransactions(YNAB, null),
    /Target on 2024-06-29 is split, and a part has no category/,
  );
  assert.deepEqual(rows('chk'), []);
  svc.importAppTransactions(YNAB, {
    categories: [{ key: 'Fun: Gifts', target: { to: 'category', categoryId: idOf('Misc') } }],
  });
  assert.equal(parts(rows('chk').find((t) => t.name === 'Target')!.id).length, 2);
});

test('Actual: parts that could belong to either of two splits, or to none, are never saved', () => {
  const { svc } = setUp();
  const p = svc.previewAppImport(
    actual([
      'Checking,2024-06-23,Target,(SPLIT INTO 2) ,,,0,-30,Cleared',
      'Checking,2024-06-23,Target,(SPLIT 1 OF 2) ,Usual,Groceries,-10,0,Cleared',
      'Checking,2024-06-23,Target,(SPLIT 1 OF 2) ,Usual,Gifts,-10,0,Cleared',
      'Checking,2024-06-23,Target,(SPLIT 2 OF 2) ,Usual,Gifts,-20,0,Cleared',
      'Checking,2024-06-22,Shop,(SPLIT INTO 2) ,,,0,-30,Cleared',
      'Checking,2024-06-22,Shop,(SPLIT 1 OF 2) ,Usual,Gifts,-10,0,Cleared',
      'Checking,2024-06-22,Shop,(SPLIT 2 OF 2) ,Usual,Gifts,-10,0,Cleared',
    ]),
    null,
  )!;
  assert.equal(p.counts.new, 0);
  assert.equal(p.counts.unreadable, 7);
});

test('a transfer with no transfer category has to be given one first', () => {
  const { svc, db, idOf, rows } = setUp();
  db.exec("UPDATE categories SET kind = 'expense', name = 'Moves' WHERE name = 'Transfers'");
  const p = svc.previewAppImport(YNAB, null)!;
  assert.equal(p.categories.find((c) => c.transfer)!.target, null);
  assert.throws(() => svc.importAppTransactions(YNAB, null), /Choose a category for Transfers/);
  const choose = (target: unknown) => ({ categories: [{ key: TRANSFER_KEY, target }] });
  assert.throws(() => svc.previewAppImport(YNAB, choose({ to: 'auto' })), /Choose a category for transfers/);
  svc.importAppTransactions(YNAB, choose({ to: 'category', categoryId: idOf('Moves') }));
  assert.equal(rows('visa')[0].category, 'Moves');
});

test('a linked account takes only the days before its link, and one not synced yet is refused', () => {
  const { svc, db } = setUp();
  db.exec(
    `INSERT INTO accounts (account_id, item_id, name, type) VALUES ('old', 'bank', 'Old Savings', 'depository');`,
  );
  const p = svc.previewAppImport(YNAB, null)!;
  assert.equal(p.accounts[2].accountId, null);
  assert.equal(p.into.find((a) => a.accountId === 'old')!.needsSync, true);
  const intoOld = { accounts: [{ name: 'Checking', accountId: 'old' }] };
  assert.throws(() => svc.previewAppImport(YNAB, intoOld), /Sync Old Savings first/);
  db.exec(
    "INSERT INTO transactions (transaction_id, account_id, date, name, amount) VALUES ('s', 'old', '2024-06-20', 'x', 1)",
  );
  const synced = svc.previewAppImport(YNAB, intoOld)!;
  assert.equal(synced.accounts[0].linkedFrom, '2024-06-20');
  assert.equal(synced.counts.linked, 4);
});

test('imported categories suggest no rules, but ones you pick on a bank file still do', () => {
  const { svc, services, db, idOf } = setUp();
  svc.importAppTransactions(
    ynab(
      [1, 2, 3].map(
        (d) => `"Checking","","06/1${d}/2024","Shop","E: Groceries","E","Groceries","",$${d}.00,$0.00,"Cleared"`,
      ),
    ),
    null,
  );
  assert.deepEqual(services.ruleService.getRuleSuggestions(), []);
  db.prepare(
    `INSERT INTO transactions (transaction_id, account_id, date, name, amount, category_id, category_source, import_source)
    VALUES ('a', 'chk', '2026-01-01', 'Cafe', 1, :c, 'user', 'csv'), ('b', 'chk', '2026-01-02', 'Cafe', 1, :c, 'user', 'csv')`,
  ).run({
    c: idOf('Dining Out'),
  });
  assert.deepEqual(
    services.ruleService.getRuleSuggestions().map((s) => s.pattern),
    ['Cafe'],
  );
});

test('what an import refuses, saving nothing', () => {
  const { svc, stores, rows } = setUp();
  const before = stores.categories.countCategories();
  assert.throws(() => svc.previewAppImport('', null), /empty/);
  assert.throws(
    () => svc.importAppTransactions('Date,Description,Amount\n01/05/2026,Coffee,-4.50\n', null),
    /isn't an export/,
  );
  assert.throws(
    () => svc.previewAppImport(YNAB, { accounts: [{ name: 'Visa', accountId: 'loan' }] }),
    /bank account or a card/,
  );
  assert.throws(
    () => svc.previewAppImport(YNAB, { accounts: [{ name: 'Visa', accountId: 'nope' }] }),
    /No such account/,
  );
  assert.throws(() => svc.previewAppImport(YNAB, { accounts: {} }), /must be a list/);
  const gifts = (target: unknown) => ({ categories: [{ key: 'Fun: Gifts', target }] });
  assert.throws(() => svc.previewAppImport(YNAB, gifts({ to: 'category', categoryId: 999 })), /is gone/);
  assert.throws(() => svc.previewAppImport(YNAB, gifts({ to: 'hidden' })), /hidden/);
  assert.throws(() => svc.previewAppImport(YNAB, gifts({ to: 'new', kind: 'fun' })), /Choose where/);
  const many = ynab(
    Array.from(
      { length: MAX_APP_IMPORT_ACCOUNT_ROWS + 1 },
      () => '"Checking","","06/13/2024","M","","","","",$5.00,$0.00,"Cleared"',
    ),
  );
  assert.throws(
    () => svc.previewAppImport(many, { accounts: [{ name: 'Checking', accountId: 'chk' }] }),
    /Leave it out/,
  );
  // Too big for one account, so it starts left out, and the rest of the file can still go in.
  assert.equal(svc.previewAppImport(many, null)!.accounts[0].accountId, null);
  // The same for two that are too big only together.
  let half = 0;
  const two = many.replace(/"Checking"/g, (name) => (half++ % 2 ? '"checking "' : name));
  assert.deepEqual(
    svc.previewAppImport(two, null)!.accounts.map((a) => a.accountId),
    [null, null],
  );
  assert.equal(stores.categories.countCategories(), before);
  assert.deepEqual(rows('chk'), []);
});

test('the routes take the file with your choices, past the JSON size limit', async (t: TestContext) => {
  const { db, rows } = setUp();
  const config = { appPasscode: 'test-pass', encryptionKey: randomBytes(32), plaidEnv: 'sandbox', timezone: 'UTC' };
  const app = createApp({ ...buildTestWiring(db, { config }), getConfig: () => config });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const post = (path: string, body: string, auth = 'Passcode test-pass') =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'text/plain', Authorization: auth }, body });

  // About 1 MB: over the 100 KB JSON limit.
  const text = ynab(
    Array.from(
      { length: 8000 },
      (_, i) =>
        `"Checking","","06/13/2024","Shop ${i}","E: Groceries","E","Groceries","a memo",$1.${(i % 90) + 10},$0.00,"Cleared"`,
    ),
  );
  const choices: AppImportChoices = { accounts: [{ name: 'Checking', accountId: 'visa' }] };
  const preview = await post('/imports/app/preview', JSON.stringify({ text, choices }));
  assert.equal(preview.status, 200);
  assert.equal(((await preview.json()) as AppImportPreview).counts.new, 8000);
  const done = await post('/imports/app', JSON.stringify({ text, choices }));
  assert.equal(done.status, 201);
  assert.equal(((await done.json()) as AppImportResult).added, 8000);
  assert.equal(rows('visa').length, 8000);

  const other = await post(
    '/imports/app/preview',
    JSON.stringify({ text: 'Date,Description,Amount\n1/5/2026,A,-4\n' }),
  );
  assert.equal(await other.json(), null);
  assert.equal((await post('/imports/app', 'not json')).status, 400);
  assert.equal((await post('/imports/app', '{}', 'Passcode wrong')).status, 401);
});
