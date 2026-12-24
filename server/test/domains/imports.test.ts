// Importing transactions from bank files (issue #139): OFX/QFX and CSV, the sign, the column
// map, duplicates and the cut-off at a linked account's bank link. Made-up data only.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { encrypt } from '../../src/utils/crypto.ts';
import { plaidClient } from '../../src/clients/plaid/plaid-client.ts';
import type { LinkRow } from '../../src/db/types/link.ts';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring } from '../wiring.ts';
import { ruleFields } from '../../src/domains/transactions/rule-service.ts';
import { parseOfx, readCsvTable, guessColumnMap, readCsvRows } from '../../src/domains/transactions/import-files.ts';
import { markImportRows } from '../../src/domains/transactions/import-service.ts';
import type { ImportPreview, ImportResult } from '../../../shared/types/imports.ts';

// An OFX 1 (SGML) statement: unclosed tags, a header before <OFX>, money out negative.
const OFX = `OFXHEADER:100
DATA:OFXSGML
VERSION:102

<OFX>
<BANKMSGSRSV1><STMTTRNRS><STMTRS>
<BANKACCTFROM><BANKID>000000000<ACCTID>1111<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>20260101<DTEND>20260131
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260105120000[-7:MST]
<TRNAMT>-4.50
<FITID>A-1
<NAME>CORNER COFFEE &amp; BAGELS
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260115
<TRNAMT>2000.00
<FITID>A-2
<NAME>PAYROLL
<MEMO>ACME INC
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260120
<TRNAMT>-60.25
<FITID>A-3
<MEMO>FRESH MARKET 42
</STMTTRN>
</BANKTRANLIST>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>
`;

// A bank CSV with a line about the account above the header, and money out negative.
const CSV = `Account: Everyday Checking ****1111
Date,Description,Amount,Balance
01/05/2026,Corner Coffee,-4.50,995.50
01/15/2026,"Payroll, Acme",2000.00,2995.50
01/20/2026,Fresh Market,-60.25,2935.25
01/21/2026,Fresh Market,-60.25,2875.00
not a date,Mystery,-1.00,2874.00
`;

function setUp() {
  const db = openDatabase(':memory:');
  db.exec(`INSERT INTO items (item_id, access_token_enc, kind) VALUES ('manual', '', 'manual'), ('bank', 'x', 'bank');
    INSERT INTO accounts (account_id, item_id, name, type) VALUES
      ('cash', 'manual', 'Credit union checking', 'depository'),
      ('linked', 'bank', 'Checking', 'depository'),
      ('car', 'manual', 'Car loan', 'loan');`);
  const wiring = buildTestWiring(db);
  const rows = (accountId: string) =>
    db
      .prepare(
        `SELECT t.date, t.name, t.amount, t.import_source, t.category_source, c.name AS category
         FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
         WHERE t.account_id = ? ORDER BY t.date, t.name`,
      )
      .all(accountId) as {
      date: string;
      name: string;
      amount: number;
      import_source: string | null;
      category_source: string | null;
      category: string | null;
    }[];
  return { db, rows, svc: wiring.services.importService, ...wiring };
}

test('parseOfx reads each statement transaction, with money out positive', () => {
  assert.deepEqual(parseOfx(OFX), [
    { line: 10, date: '2026-01-05', name: 'CORNER COFFEE & BAGELS', amount: 4.5, bankId: 'A-1' },
    { line: 17, date: '2026-01-15', name: 'PAYROLL', amount: -2000, bankId: 'A-2' },
    { line: 25, date: '2026-01-20', name: 'FRESH MARKET 42', amount: 60.25, bankId: 'A-3' },
  ]);
  // OFX 2 is XML, with closed tags.
  const xml =
    '<?xml version="1.0"?><OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><BANKTRANLIST>' +
    '<STMTTRN><DTPOSTED>20260301</DTPOSTED><TRNAMT>-19.99</TRNAMT><FITID>X9</FITID><NAME>Streaming</NAME></STMTTRN>' +
    '</BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>';
  assert.deepEqual(parseOfx(xml), [{ line: 1, date: '2026-03-01', name: 'Streaming', amount: 19.99, bankId: 'X9' }]);
});

test('parseOfx refuses a file with more than one account', () => {
  const two = OFX.replace('</OFX>', '<BANKACCTFROM><ACCTID>2222</BANKACCTFROM></OFX>');
  assert.throws(() => parseOfx(two), /2 accounts/);
});

test('the CSV column map is guessed from the header and the values', () => {
  const table = readCsvTable(CSV)!;
  assert.deepEqual(table.headers, ['Date', 'Description', 'Amount', 'Balance']);
  assert.equal(table.rows[0].line, 3);
  assert.deepEqual(guessColumnMap(table), {
    date: 0,
    description: 1,
    amount: 2,
    debit: null,
    credit: null,
    dateOrder: 'mdy',
    moneyOut: 'negative',
  });
  // Money out and money in in two columns, and day-first dates.
  const two = readCsvTable('Posted,Payee,Withdrawals,Deposits\n31/01/2026,Rent,1200.00,\n01/02/2026,Pay,,2000\n')!;
  const map = guessColumnMap(two);
  assert.deepEqual(map, {
    date: 0,
    description: 1,
    amount: null,
    debit: 2,
    credit: 3,
    dateOrder: 'dmy',
    moneyOut: 'negative',
  });
  assert.deepEqual(
    readCsvRows(two, map).map((r) => [r.date, r.amount]),
    [
      ['2026-01-31', 1200],
      ['2026-02-01', -2000],
    ],
  );
  // A card's export that writes charges as positive: most rows are spending, so positive is money out.
  const card = readCsvTable('Date,Merchant,Amount\n2026-01-02,Gas,40\n2026-01-03,Food,12\n2026-01-09,Payment,-500\n')!;
  assert.equal(guessColumnMap(card).moneyOut, 'positive');
  assert.deepEqual(
    readCsvRows(card, guessColumnMap(card)).map((r) => r.amount),
    [40, 12, -500],
  );
});

test('a row whose money out or in cannot be read is unreadable, not $0', () => {
  const table = readCsvTable(
    'Date,Payee,Out,In\n1/5/2026,A,12.x4,0.00\n1/6/2026,B,5.00,-\n1/7/2026,C,,\n1/8/2026,D,#VALUE!,0.00\n1/9/2026,E,N/A,7.00\n',
  )!;
  const map = { ...guessColumnMap(table), amount: null, debit: 2, credit: 3 };
  assert.deepEqual(
    readCsvRows(table, map).map((r) => r.amount),
    [null, 5, null, null, -7],
  );
});

test('a duplicate is matched one for one by day and amount, the same name first', () => {
  const row = (line: number, name: string, amount = 5, bankId: string | null = null) => ({
    line,
    date: '2026-01-05',
    name,
    amount,
    bankId,
    transactionId: bankId ? `ofx-${bankId}` : null,
  });
  const existing = [{ transaction_id: 'p1', date: '2026-01-05', amount: 5, name: 'Bagels', import_source: null }];
  // Two $5 rows, one $5 in the app: the one with its name is the duplicate.
  assert.deepEqual(markImportRows([row(1, 'Coffee'), row(2, 'BAGELS')], existing, null, 'csv'), ['new', 'duplicate']);
  // An OFX row isn't matched to a different OFX row on day and amount: two coffees really happened.
  assert.deepEqual(
    markImportRows(
      [row(1, 'Coffee', 5, 'b')],
      [{ transaction_id: 'ofx-a', date: '2026-01-05', amount: 5, name: 'Coffee', import_source: 'ofx' }],
      null,
      'ofx',
    ),
    ['new'],
  );
  // The same bank id twice in one file is one transaction.
  assert.deepEqual(markImportRows([row(1, 'Coffee', 5, 'a'), row(2, 'Coffee', 5, 'a')], [], null, 'ofx'), [
    'new',
    'duplicate',
  ]);
  // On or after the link's first day: left to the link.
  assert.deepEqual(markImportRows([row(1, 'Coffee')], [], '2026-01-05', 'csv'), ['linked']);
  // Dated a few days apart: the same charge when the other copy came from a bank sync or the
  // other kind of file (made one day, posted another), the closest first; not within one kind.
  const synced = [
    { transaction_id: 'p7', date: '2026-01-07', amount: 5, name: 'COFFEE', import_source: null },
    { transaction_id: 'p8', date: '2026-01-08', amount: 5, name: 'COFFEE', import_source: null },
  ];
  assert.deepEqual(markImportRows([row(1, 'Coffee')], synced, null, 'csv'), ['duplicate']);
  assert.deepEqual(markImportRows([row(1, 'Coffee'), row(2, 'Coffee'), row(3, 'Coffee')], synced, null, 'csv'), [
    'duplicate',
    'duplicate',
    'new',
  ]);
  const csvTwoDaysOn = [
    { transaction_id: 'c1', date: '2026-01-07', amount: 5, name: 'Coffee', import_source: 'csv' as const },
  ];
  assert.deepEqual(markImportRows([row(1, 'Coffee')], csvTwoDaysOn, null, 'csv'), ['new']);
  assert.deepEqual(markImportRows([row(1, 'Coffee')], csvTwoDaysOn, null, 'ofx'), ['duplicate']);
  const weekOn = [{ transaction_id: 'p', date: '2026-01-12', amount: 5, name: 'Coffee', import_source: null }];
  assert.deepEqual(markImportRows([row(1, 'Coffee')], weekOn, null, 'csv'), ['new']);
});

test('an OFX file imports into an account you added, sorted by your rules, and again adds nothing', (t: TestContext) => {
  const { db, rows, svc, services } = setUp();
  const groceries = (db.prepare("SELECT id FROM categories WHERE name = 'Groceries'").get() as { id: number }).id;
  services.ruleService.saveRule(ruleFields({ pattern: 'fresh market', category_id: groceries }, {}, '2026-12-01'));

  const preview = svc.previewImport('cash', OFX, null);
  assert.equal(preview.format, 'ofx');
  assert.deepEqual(preview.counts, { new: 3, duplicate: 0, linked: 0, unreadable: 0 });
  assert.equal(rows('cash').length, 0, 'a preview saves nothing');

  assert.deepEqual(svc.importTransactions('cash', OFX, null), {
    added: 3,
    counts: { new: 3, duplicate: 0, linked: 0, unreadable: 0 },
  });
  const saved = rows('cash');
  assert.deepEqual(
    saved.map((r) => [r.date, r.name, r.amount, r.import_source, r.category]),
    [
      ['2026-01-05', 'CORNER COFFEE & BAGELS', 4.5, 'ofx', 'Uncategorized'],
      ['2026-01-15', 'PAYROLL', -2000, 'ofx', 'Uncategorized'],
      ['2026-01-20', 'FRESH MARKET 42', 60.25, 'ofx', 'Groceries'],
    ],
  );
  assert.equal(saved[2].category_source, 'rule');

  // The same file again, and a CSV of the same days: all already there.
  assert.equal(svc.importTransactions('cash', OFX, null).added, 0);
  const csvPreview = svc.previewImport('cash', CSV, null);
  assert.deepEqual(csvPreview.counts, { new: 1, duplicate: 3, linked: 0, unreadable: 1 });
  // The new one (the second Fresh Market) comes first.
  assert.deepEqual(csvPreview.rows[0], {
    line: 6,
    date: '2026-01-21',
    name: 'Fresh Market',
    amount: 60.25,
    status: 'new',
  });
  t.diagnostic(`rows after: ${rows('cash').length}`);
});

test('a CSV import saves its column map, and the next file uses it', () => {
  const { db, rows, svc } = setUp();
  const map = {
    date: 0,
    description: 1,
    amount: 2,
    debit: null,
    credit: null,
    dateOrder: 'mdy',
    moneyOut: 'negative',
  };
  const result: ImportResult = svc.importTransactions('cash', CSV, map);
  assert.equal(result.added, 4);
  assert.deepEqual(
    rows('cash').map((r) => [r.date, r.name, r.amount, r.import_source]),
    [
      ['2026-01-05', 'Corner Coffee', 4.5, 'csv'],
      ['2026-01-15', 'Payroll, Acme', -2000, 'csv'],
      ['2026-01-20', 'Fresh Market', 60.25, 'csv'],
      ['2026-01-21', 'Fresh Market', 60.25, 'csv'],
    ],
  );
  const saved = db.prepare("SELECT import_column_map FROM accounts WHERE account_id = 'cash'").get() as {
    import_column_map: string;
  };
  assert.deepEqual(JSON.parse(saved.import_column_map), map);

  // A file whose header can't be guessed (no words in it) reads with the saved map.
  const next = 'A,B,C,D\n02/01/2026,Bakery,-8.00,100\n';
  const preview: ImportPreview = svc.previewImport('cash', next, null);
  assert.deepEqual(preview.columnMap, map);
  assert.deepEqual(preview.rows[0], { line: 2, date: '2026-02-01', name: 'Bakery', amount: 8, status: 'new' });
});

test('a linked account takes only what came before its bank link', () => {
  const { db, rows, svc } = setUp();
  assert.throws(() => svc.previewImport('linked', OFX, null), /Sync this account first/);
  db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount)
    VALUES ('plaid-1', 'linked', '2026-01-15', 'PAYROLL', -2000)`);
  const preview = svc.previewImport('linked', OFX, null);
  assert.equal(preview.linkedFrom, '2026-01-15');
  assert.deepEqual(preview.counts, { new: 1, duplicate: 0, linked: 2, unreadable: 0 });
  assert.equal(svc.importTransactions('linked', OFX, null).added, 1);
  assert.deepEqual(
    rows('linked').map((r) => [r.date, r.import_source]),
    [
      ['2026-01-05', 'ofx'],
      ['2026-01-15', null],
    ],
  );
  // The import doesn't move where the link starts.
  assert.equal(svc.previewImport('linked', OFX, null).linkedFrom, '2026-01-15');
});

test('what an import refuses', () => {
  const { svc } = setUp();
  assert.throws(() => svc.previewImport('nope', OFX, null), /No such account/);
  assert.throws(() => svc.previewImport('car', OFX, null), /bank account or a card/);
  assert.throws(() => svc.previewImport('cash', '   ', null), /empty/);
  assert.throws(() => svc.previewImport('cash', 'just,a,header\n', null), /No transactions/);
  assert.throws(() => svc.previewImport('cash', CSV, { date: 0, description: 9 }), /description column isn't/);
  assert.throws(
    () => svc.previewImport('cash', CSV, { date: 0, description: 1, debit: 2, dateOrder: 'mdy', moneyOut: 'negative' }),
    /amount column, or both/,
  );
  assert.throws(
    () =>
      svc.previewImport('cash', CSV, { date: 0, description: 1, amount: 2, dateOrder: 'ydm', moneyOut: 'negative' }),
    /dates are written/,
  );
});

test('the routes take the file as text, past the JSON size limit', async (t: TestContext) => {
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

  // About 300 KB: over the 100 KB JSON limit.
  const lines = Array.from({ length: 6000 }, (_, i) => `2025-01-01,Shop number ${i} with a long name,-1.${i % 100}`);
  const big = `Date,Description,Amount\n${lines.join('\n')}\n`;
  const map = encodeURIComponent(
    JSON.stringify({
      date: 0,
      description: 1,
      amount: 2,
      debit: null,
      credit: null,
      dateOrder: 'ymd',
      moneyOut: 'negative',
    }),
  );
  const preview = await post(`/imports/preview?account_id=cash&column_map=${map}`, big);
  assert.equal(preview.status, 200);
  assert.equal(((await preview.json()) as ImportPreview).counts.new, 6000);

  const done = await post(`/imports?account_id=cash&column_map=${map}`, big);
  assert.equal(done.status, 201);
  assert.equal(((await done.json()) as ImportResult).added, 6000);
  assert.equal(rows('cash').length, 6000);

  assert.equal((await post('/imports?account_id=cash&column_map=nope', big)).status, 400);
  assert.equal((await post('/imports?account_id=cash', big, 'Passcode wrong')).status, 401);
});

// Syncs the linked bank with Plaid sending these as new.
async function syncAdded(db: ReturnType<typeof openDatabase>, added: Record<string, unknown>[]) {
  const encryptionKey = randomBytes(32);
  db.prepare("UPDATE items SET access_token_enc = ? WHERE item_id = 'bank'").run(encrypt('access', encryptionKey));
  const base = { account_id: 'linked', merchant_name: null, iso_currency_code: 'USD', pending: false };
  const plaid = {
    transactionsSync: async () => ({
      data: {
        added: added.map((t) => ({ ...base, ...t })),
        modified: [],
        removed: [],
        has_more: false,
        next_cursor: 'c1',
        accounts: [],
      },
    }),
    accountsGet: async () => ({
      data: { accounts: [{ account_id: 'linked', name: 'Checking', type: 'depository', balances: { current: 1 } }] },
    }),
    liabilitiesGet: async () => {
      throw Object.assign(new Error('no'), { response: { data: { error_code: 'PRODUCTS_NOT_SUPPORTED' } } });
    },
  };
  const { syncService } = buildTestWiring(db, {
    plaid: plaidClient(plaid as never),
    config: { encryptionKey },
  } as never).services;
  await syncService.syncConnection(db.prepare("SELECT * FROM items WHERE item_id = 'bank'").get() as LinkRow, 'auto');
}

test('a sync that brings in history already imported replaces the imported copies', async () => {
  const { db, rows, svc } = setUp();
  // Plaid's first sync brought only recent days.
  db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount)
    VALUES ('plaidpay', 'linked', '2026-01-15', 'PAYROLL', -2000)`);
  assert.equal(svc.importTransactions('linked', OFX, null).added, 1); // the coffee on Jan 5
  // The rest of the history arrives: the same coffee, posted a day later, and an older charge.
  await syncAdded(db, [
    { transaction_id: 'plaidcoffee', date: '2026-01-06', name: 'Corner Coffee', amount: 4.5 },
    { transaction_id: 'plaidold', date: '2025-12-20', name: 'Bookshop', amount: 4.5 },
    { transaction_id: 'plaidpend', date: '2026-01-05', name: 'Pending', amount: 4.5, pending: true },
  ]);
  assert.deepEqual(
    rows('linked').map((r) => [r.date, r.name, r.import_source]),
    [
      ['2025-12-20', 'Bookshop', null],
      ['2026-01-05', 'Pending', null],
      ['2026-01-06', 'Corner Coffee', null],
      ['2026-01-15', 'PAYROLL', null],
    ],
  );
});

test("the bank's copy of an imported charge and payment keeps what someone owes you and what they paid", async () => {
  const { db, rows, services, stores } = setUp();
  const dining = (db.prepare("SELECT id FROM categories WHERE name = 'Dining Out'").get() as { id: number }).id;
  db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount, import_source) VALUES
    ('dinner', 'linked', '2026-01-05', 'Dinner', 120, 'ofx'), ('zelle', 'linked', '2026-01-08', 'Zelle', -90, 'ofx')`);
  const [, sam] = services.splitService.saveSplits('dinner', [
    { category_id: dining, amount: 30 },
    { category_id: dining, amount: 90, owed_by: 'Sam' },
  ]);
  services.paybackService.addPayback(sam.id, { transaction_id: 'zelle' }, '2026-01-10');

  await syncAdded(db, [
    { transaction_id: 'bank-dinner', date: '2026-01-06', name: 'Dinner', amount: 120 },
    { transaction_id: 'bank-zelle', date: '2026-01-08', name: 'Zelle', amount: -90 },
  ]);
  assert.equal(rows('linked').length, 2);
  assert.deepEqual(
    stores.reports.owed
      .getPaybacksOfTransactionOldestFirst('bank-dinner')
      .map((p) => [p.split_id, p.owed_by, p.transaction_id, p.amount]),
    [[sam.id, 'Sam', 'bank-zelle', 90]],
  );

  // A later sync says less came in: the rest is owed again.
  await syncAdded(db, [{ transaction_id: 'bank-zelle', date: '2026-01-08', name: 'Zelle', amount: -60 }]);
  assert.equal(stores.reports.owed.getOwedPart(sam.id)?.remaining, 30);
});

test("the bank's copy of an imported charge keeps what you set on it", async () => {
  const { db, services, stores } = setUp();
  const travel = (db.prepare("SELECT id FROM categories WHERE name = 'Travel'").get() as { id: number }).id;
  db.exec(`INSERT INTO funds (id, name) VALUES (1, 'Trips');
    INSERT INTO transactions (transaction_id, account_id, date, name, amount, import_source)
    VALUES ('hotel', 'linked', '2026-01-05', 'Hotel', 120, 'ofx')`);
  services.transactionService.changeTransactions({
    ids: ['hotel'],
    category_id: travel,
    fund_id: 1,
    tax_tag: 'charity',
    hidden: true,
  });
  services.transactionService.changeTransactionDetails('hotel', { note: 'Retreat', display_name: 'Lodge' });
  services.receiptService.addReceipt('hotel', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]));

  await syncAdded(db, [{ transaction_id: 'bank-hotel', date: '2026-01-06', name: 'Hotel', amount: 120 }]);
  assert.equal(stores.transactions.getTransactionById('hotel'), undefined);
  const now = stores.transactions.getTransactionById('bank-hotel')!;
  assert.deepEqual(
    [now.category_id, now.category_source, now.fund_id, now.fund_source, now.hidden],
    [travel, 'user', 1, 'user', 1],
  );
  assert.equal(stores.transactions.getTransactionTaxTag('bank-hotel'), 'charity');
  assert.deepEqual(
    { ...stores.transactions.getTransactionNote('bank-hotel') },
    { note: 'Retreat', display_name: 'Lodge' },
  );
  assert.equal(stores.receipts.getReceiptsForTransaction('bank-hotel').length, 1);

  // A category you checked stays checked, when the bank's copy lands in the same one.
  const uncategorized = (db.prepare("SELECT id FROM categories WHERE name = 'Uncategorized'").get() as { id: number })
    .id;
  db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount, import_source)
    VALUES ('taxi', 'linked', '2026-01-20', 'Taxi', 31, 'ofx')`);
  stores.transactions.setCheckedCategory('taxi', uncategorized);
  await syncAdded(db, [{ transaction_id: 'bank-taxi', date: '2026-01-20', name: 'Taxi', amount: 31 }]);
  assert.equal(stores.transactions.getTransactionById('bank-taxi')?.checked_category_id, uncategorized);

  // Another name: it may be another purchase, so it keeps counting.
  db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount, import_source, hidden)
    VALUES ('coffee', 'linked', '2026-02-05', 'Coffee', 4.5, 'ofx', 1)`);
  stores.transactions.setCheckedCategory('coffee', uncategorized);
  await syncAdded(db, [{ transaction_id: 'books', date: '2026-02-06', name: 'Bookshop', amount: 4.5 }]);
  assert.equal(stores.transactions.getTransactionById('coffee'), undefined);
  assert.equal(stores.transactions.getTransactionById('books')?.hidden, 0);
  assert.equal(stores.transactions.getTransactionById('books')?.checked_category_id, null);
});

test('two imported purchases of the same amount: what someone owes you stays with the right one', async () => {
  // The bank's names and dates for them. It can name them its own way, date them later and send them in any order.
  const cases: [string, string, string, string][] = [
    ['Sushi Bar', '2026-01-04', 'Bookshop Main St', '2026-01-02'],
    ['SUSHI BAR SEATTLE WA', '2026-01-03', 'BOOKSHOP 0012', '2026-01-04'],
    ['SUSHI BAR SEATTLE WA', '2026-01-04', 'BOOKSHOP 0012', '2026-01-05'],
    ['TST* 8841', '2026-01-02', 'SQ* 2210', '2026-01-03'],
  ];
  for (const [sushi, sushiDate, books, booksDate] of cases)
    for (const newestFirst of [true, false]) {
      const { db, services, rows } = setUp();
      const dining = (db.prepare("SELECT id FROM categories WHERE name = 'Dining Out'").get() as { id: number }).id;
      db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount, import_source) VALUES
        ('sushi', 'linked', '2026-01-02', 'SUSHI BAR', 50, 'ofx'), ('books', 'linked', '2026-01-03', 'BOOKSHOP', 50, 'ofx')`);
      services.splitService.saveSplits('sushi', [
        { category_id: dining, amount: 20 },
        { category_id: dining, amount: 30, owed_by: 'Sam' },
      ]);
      const sent = [
        { transaction_id: 'bank-sushi', date: sushiDate, name: sushi, amount: 50 },
        { transaction_id: 'bank-books', date: booksDate, name: books, amount: 50 },
      ];
      await syncAdded(db, newestFirst ? sent.toReversed() : sent);
      const what = `${sushi} on ${sushiDate}, ${newestFirst ? 'newest' : 'oldest'} first`;
      assert.equal(rows('linked').length, 2, what);
      assert.deepEqual(
        [...services.splitService.getSplitsOfTransactions(['bank-sushi', 'bank-books']).keys()],
        ['bank-sushi'],
        what,
      );
    }
});

test('a charge and its payment that both get smaller: what is owed fits after one sync', async () => {
  const { db, services, stores } = setUp();
  const dining = (db.prepare("SELECT id FROM categories WHERE name = 'Dining Out'").get() as { id: number }).id;
  db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount) VALUES
    ('dinner', 'linked', '2026-01-05', 'Dinner', 120), ('zelle', 'linked', '2026-01-08', 'Zelle', -90)`);
  const [, sam] = services.splitService.saveSplits('dinner', [
    { category_id: dining, amount: 30 },
    { category_id: dining, amount: 90, owed_by: 'Sam' },
  ]);
  services.paybackService.addPayback(sam.id, { transaction_id: 'zelle' }, '2026-01-10');
  await syncAdded(db, [
    { transaction_id: 'dinner', date: '2026-01-05', name: 'Dinner', amount: 60 },
    { transaction_id: 'zelle', date: '2026-01-08', name: 'Zelle', amount: -50 },
  ]);
  const part = stores.reports.owed.getOwedPart(sam.id)!;
  assert.deepEqual([part.amount, part.paid_back, part.remaining], [60, 50, 10]);
});

test('a CSV row a day or two before the link starts is matched to the synced copy', () => {
  const { db, svc } = setUp();
  db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount)
    VALUES ('p1', 'linked', '2026-01-21', 'FRESH MARKET', 60.25)`);
  const map = { date: 0, description: 1, amount: 2, debit: null, credit: null, dateOrder: 'mdy', moneyOut: 'negative' };
  // Fresh Market Jan 20 in the file is Plaid's Jan 21; the Jan 21 row is on the link's days.
  assert.deepEqual(svc.previewImport('linked', CSV, map).counts, { new: 2, duplicate: 1, linked: 1, unreadable: 1 });
});

test('an OFX file over the row limit is refused before it is read', () => {
  const { svc } = setUp();
  const many = `<OFX><BANKTRANLIST>${'<STMTTRN><DTPOSTED>20260101<TRNAMT>-1<FITID>x</STMTTRN>'.repeat(20001)}</BANKTRANLIST></OFX>`;
  const started = Date.now();
  assert.throws(() => svc.previewImport('cash', many, null), /over 20,000 rows/);
  assert.ok(Date.now() - started < 2000);
});
