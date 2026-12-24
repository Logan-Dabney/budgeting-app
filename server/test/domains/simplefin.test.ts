// SimpleFIN from a pasted token to saved transactions: signs, history, pending charges that post,
// banks that fail or join later, and the limit on how often it is asked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { SimplefinError } from '../../src/clients/simplefin/simplefin-client.ts';
import { matchReplacedCharges, guessAccountKind } from '../../src/domains/accounts/simplefin-helpers.ts';
import { addDays } from '../../src/utils/dates.ts';
import type {
  SimplefinAccount,
  SimplefinAnswer,
  SimplefinProblem,
  SimplefinQuery,
  SimplefinTransaction,
} from '../../src/clients/simplefin/types/simplefin-client.ts';
import { buildTestWiring, OWNER_ID } from '../wiring.ts';
import { fakePlaid, fakeSimplefin } from '../fakes.ts';

const TODAY = '2026-12-22';
const seconds = (day: string, hour = 19) => Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00Z`) / 1000;

const tx = (id: string, day: string, amount: number, extra: Partial<SimplefinTransaction> = {}) => ({
  id,
  postedAt: seconds(day),
  madeAt: null,
  amount,
  description: id.toUpperCase(),
  payee: null,
  pending: false,
  ...extra,
});
const pendingTx = (id: string, day: string, amount: number, description = id.toUpperCase()): SimplefinTransaction =>
  tx(id, day, amount, { postedAt: null, madeAt: seconds(day), pending: true, description });
const account = (id: string, extra: Partial<SimplefinAccount> = {}): SimplefinAccount => ({
  id,
  connId: 'c1',
  bankName: 'First Bank',
  name: 'Checking',
  currency: 'USD',
  balance: 100,
  available: 90,
  transactions: [],
  ...extra,
});
const problem = (message: string, ids: Partial<SimplefinProblem> = {}): SimplefinProblem => ({
  message,
  connId: null,
  accountId: null,
  tooManyRequests: false,
  ...ids,
});

// A server with SimpleFIN linked. `bank` is what SimpleFIN has; each request is answered from it the
// way SimpleFIN does (its date range, the accounts asked for). `clock.now` moves the time.
function setup() {
  const db = openDatabase(':memory:');
  const clock = { now: new Date(`${TODAY}T20:00:00Z`) };
  const bank: SimplefinAnswer & { fail: ((q: SimplefinQuery) => Error | null) | null } = {
    accounts: [],
    problems: [],
    fail: null,
  };
  const answer = (q: SimplefinQuery): SimplefinAnswer => {
    const failure = bank.fail?.(q);
    if (failure) throw failure;
    const inRange = (t: SimplefinTransaction) => {
      const time = t.postedAt ?? t.madeAt;
      return time === null || (time >= seconds(q.from, 0) && (!q.before || time < seconds(q.before, 0)));
    };
    return {
      problems: bank.problems,
      accounts: bank.accounts
        .filter((a) => !q.accountIds || q.accountIds.includes(a.id))
        .map((a) => ({ ...a, transactions: a.transactions && a.transactions.filter(inRange) })),
    };
  };
  const simplefin = fakeSimplefin({ answer });
  const plaid = fakePlaid();
  const build = () => buildTestWiring(db, { simplefin, plaid, now: () => clock.now });
  const { services, stores, logService } = build();
  const rows = (sql: string) =>
    db
      .prepare(sql)
      .all()
      .map((r) => ({ ...r }));
  return {
    db,
    clock,
    bank,
    simplefin,
    plaid,
    services,
    stores,
    logService,
    build,
    rows,
    link: () => services.linkService.linkSimplefin('token', 1),
    // A day later, so SimpleFIN may be asked again.
    nextDay: async () => {
      clock.now = new Date(clock.now.getTime() + 24 * 3600_000);
      return (await services.syncService.syncAllConnections('auto')).SimpleFIN;
    },
    transactions: () => rows('SELECT name, date, amount, pending FROM transactions ORDER BY date, name'),
  };
}

test('linking brings in every bank: money out is positive, what you owe is positive, and the token is encrypted', async () => {
  const s = setup();
  s.bank.accounts = [
    account('chk', { transactions: [tx('coffee', '2026-12-20', -4.5), tx('pay', '2026-12-18', 2000)] }),
    account('visa', { connId: 'c2', bankName: 'Second Bank', name: 'Rewards Visa Card', balance: -350.25 }),
    account('pts', { currency: 'https://example.com/points', balance: 90000 }),
  ];
  const linked = await s.link();
  assert.deepEqual(linked, { item_id: 'simplefin', sync: { added: 2, removed: 0 } });
  assert.deepEqual(
    s.rows('SELECT name, type, balance_current, balance_available, institution_name FROM accounts ORDER BY name'),
    [
      {
        name: 'Checking',
        type: 'depository',
        balance_current: 100,
        balance_available: 90,
        institution_name: 'First Bank',
      },
      {
        name: 'Rewards Visa Card',
        type: 'credit',
        balance_current: 350.25,
        balance_available: null,
        institution_name: 'Second Bank',
      },
    ],
  );
  assert.deepEqual(s.transactions(), [
    { name: 'PAY', date: '2026-12-18', amount: -2000, pending: 0 },
    { name: 'COFFEE', date: '2026-12-20', amount: 4.5, pending: 0 },
  ]);
  const [saved] = s.rows('SELECT * FROM items');
  assert.equal(saved.provider, 'simplefin');
  assert.ok(!JSON.stringify(saved).includes('user:pass'));
  assert.deepEqual(s.plaid.calls, [], 'Plaid is never asked about it');
});

test('two years of history come in 44 days at a time, past a quiet stretch; a bank that joins later gets its own', async () => {
  const s = setup();
  const old = (n: number) => addDays(TODAY, -n);
  s.bank.accounts = [
    account('chk', { transactions: [tx('t1', old(10), -1), tx('t2', old(120), -2), tx('t3', old(500), -3)] }),
  ];
  assert.equal((await s.link()).sync.added, 3);
  assert.equal(s.simplefin.queries.length, 17);
  for (const q of s.simplefin.queries.slice(1)) assert.equal(addDays(q.from, 44), q.before);
  assert.equal(s.simplefin.queries[1].before, s.simplefin.queries[0].from, 'no day is skipped');

  await s.nextDay();
  assert.equal(s.simplefin.queries.length, 18, 'after that, one request a sync');

  s.bank.accounts.push(account('sav', { connId: 'c2', name: 'Savings', transactions: [tx('s1', old(100), -9)] }));
  await s.nextDay();
  assert.equal(s.rows("SELECT * FROM transactions WHERE name = 'S1'").length, 1);
  assert.deepEqual(s.simplefin.queries[19].accountIds, ['sav']);
});

test('history that fails half way keeps what came in and goes on from there', async () => {
  const s = setup();
  s.bank.accounts = [account('chk', { transactions: [10, 120, 200].map((n) => tx(`t${n}`, addDays(TODAY, -n), -n)) })];
  s.bank.fail = (q) => (q.before && q.from < addDays(TODAY, -190) ? new SimplefinError('down') : null);
  assert.equal((await s.link()).sync.error, 'down');
  assert.equal(s.transactions().length, 2);
  s.bank.fail = null;
  assert.equal((await s.nextDay()).error, undefined);
  assert.equal(s.transactions().length, 3);
});

test('a bank that needs attention keeps its transactions, the others sync, and what it missed comes in later', async () => {
  const s = setup();
  const chk = account('chk', { transactions: [tx('a1', '2026-12-01', -1)] });
  const other = account('sav', { connId: 'c2', bankName: 'Second Bank', name: 'Savings' });
  s.bank.accounts = [chk, other];
  await s.link();

  s.bank.problems = [problem('Sign in again', { connId: 'c1' })];
  s.bank.accounts = [
    { ...chk, transactions: [] },
    { ...other, transactions: [tx('b1', '2026-12-22', -2)] },
  ];
  const result = await s.nextDay();
  assert.deepEqual(result, { added: 1, removed: 0, error: 'First Bank: Sign in again' });
  assert.equal(s.stores.links.getLinkById('simplefin')?.last_error, 'First Bank: Sign in again');
  assert.equal(s.transactions().length, 2);

  // Four months later it works again: the 44 days asked for don't reach back to when it stopped.
  s.clock.now = new Date('2027-05-01T20:00:00Z');
  s.bank.problems = [];
  s.bank.accounts = [{ ...chk, transactions: [tx('gap', '2027-01-05', -7), tx('new', '2027-04-30', -8)] }, other];
  await s.nextDay();
  assert.equal(s.rows("SELECT * FROM transactions WHERE name IN ('GAP', 'NEW')").length, 2);
  assert.equal(s.stores.links.getLinkById('simplefin')?.last_error, null);
});

test('an account missing from the answer is marked only when nothing else is wrong', async () => {
  const s = setup();
  s.bank.accounts = [account('chk'), account('sav', { name: 'Savings' })];
  await s.link();
  const missing = () => s.rows('SELECT remote_id FROM simplefin_accounts WHERE missing_since IS NOT NULL');
  s.bank.accounts = [account('chk')];
  s.bank.problems = [problem('Something went wrong')];
  await s.nextDay();
  assert.deepEqual(missing(), []);
  s.bank.problems = [];
  await s.nextDay();
  assert.deepEqual(missing(), [{ remote_id: 'sav' }]);
  s.bank.accounts.push(account('sav', { name: 'Savings' }));
  await s.nextDay();
  assert.deepEqual(missing(), []);
});

test('a pending charge that posts under a new id keeps your category; a dropped one goes', async () => {
  const s = setup();
  s.bank.accounts = [
    account('chk', {
      transactions: [
        pendingTx('p1', '2026-12-21', -40, 'DINER 12'),
        pendingTx('p2', '2026-12-21', -9),
        pendingTx('p3', '2026-12-21', -15),
      ],
    }),
  ];
  await s.link();
  const [shopping] = s.rows("SELECT id FROM categories WHERE name = 'Shopping'");
  s.db
    .prepare("UPDATE transactions SET category_id = :id, category_source = 'user' WHERE name = 'DINER 12'")
    .run({ id: shopping.id as number });
  s.bank.accounts[0].transactions = [
    tx('x1', '2026-12-22', -48, { description: 'DINER 12' }), // with a tip
    pendingTx('p3', '2026-12-21', -15), // still pending
  ];
  assert.deepEqual(await s.nextDay(), { added: 1, removed: 2 });
  assert.deepEqual(s.rows('SELECT name, amount, pending, category_id FROM transactions WHERE amount = 48'), [
    { name: 'DINER 12', amount: 48, pending: 0, category_id: shopping.id },
  ]);
  assert.equal(s.transactions().length, 2);

  // The bank fails: a list with nothing in it says nothing about the pending one.
  s.bank.problems = [problem('Down', { connId: 'c1' })];
  s.bank.accounts[0].transactions = [];
  await s.nextDay();
  assert.equal(s.transactions().length, 2);
});

test('matching pending charges: exact amounts first, closest first, and a tip only when it is clear', () => {
  const row = (transaction_id: string, date: string, amount: number, name = 'DINER') => ({
    transaction_id,
    date,
    amount,
    name,
    authorized_date: null as string | null,
    pending: 0,
  });
  const pairs = (gone: ReturnType<typeof row>[], arrived: ReturnType<typeof row>[]) =>
    matchReplacedCharges({ gone, arrived, earlier: [] }).map((p) => `${p.pending_transaction_id}>${p.transaction_id}`);
  const day = (n: number) => `2026-12-0${n}`;
  assert.deepEqual(pairs([row('a', day(1), 5), row('b', day(4), 5)], [row('x', day(4), 5), row('y', day(2), 5)]), [
    'b>x',
    'a>y',
  ]);
  assert.deepEqual(pairs([row('a', day(1), 5)], [row('x', day(7), 5)]), [], 'too far apart');
  const made = (r: ReturnType<typeof row>, authorized_date: string) => ({ ...r, authorized_date });
  assert.deepEqual(
    pairs([made(row('a', day(4), 5), day(4))], [made(row('x', day(4), 5), day(3)), made(row('y', day(6), 5), day(4))]),
    ['a>y'],
    'the day each was made, not the day it posted',
  );
  assert.deepEqual(
    matchReplacedCharges({
      gone: [row('a', day(1), 5)],
      arrived: [row('x', day(2), 5, 'NETFLIX')],
      earlier: [row('e', day(2), 5, 'SQ DINER LLC')],
    }),
    [],
    'one that came earlier fits as well',
  );
  assert.deepEqual(
    matchReplacedCharges({
      gone: [row('a', day(1), 5)],
      listed: [row('h', day(1), 5, 'HARDWARE')],
      arrived: [row('x', day(2), 5, 'HARDWARE')],
      earlier: [],
    }),
    [{ transaction_id: 'x', pending_transaction_id: 'h' }],
    'a charge still listed keeps its own',
  );
  assert.deepEqual(
    matchReplacedCharges({
      gone: [row('a', day(1), 5)],
      listed: [row('b', day(2), 5)],
      arrived: [row('x', day(3), 5), { ...row('c', day(2), 5), pending: 1 }],
      earlier: [],
    }),
    [{ transaction_id: 'x', pending_transaction_id: 'a' }],
    'a coffee a day: the posted one is for the charge that went',
  );
  assert.deepEqual(pairs([row('a', day(1), 40)], [row('x', day(2), 48)]), ['a>x']);
  assert.deepEqual(
    pairs([row('a', day(1), 40)], [row('x', day(2), 40, 'HARDWARE'), row('y', day(2), 48)]),
    ['a>y'],
    'the same merchant before the same amount',
  );
  assert.deepEqual(pairs([row('a', day(1), 40)], [row('x', day(2), 40, 'DINER LLC')]), ['a>x'], 'renamed');
  assert.deepEqual(pairs([row('a', day(1), 40)], [row('x', day(2), 60)]), [], 'more than a tip');
  assert.deepEqual(pairs([row('a', day(1), 40)], [row('x', day(2), 48, 'HARDWARE')]), [], 'another merchant');
  assert.deepEqual(pairs([row('a', day(1), 40)], [row('x', day(2), 48), row('y', day(2), 47)]), [], 'two choices');
});

test('SimpleFIN is asked at most as often as allowed, and a restart does not forget', async () => {
  const s = setup();
  s.bank.accounts = [account('chk')];
  await s.link();
  const asked = () => s.simplefin.queries.length;
  const before = asked();
  // A new server over the same database.
  const again = s.build().services.syncService;
  const later = (hours: number) => (s.clock.now = new Date(s.clock.now.getTime() + hours * 3600_000));
  later(0.5);
  assert.match(String((await again.syncAllConnections('button')).SimpleFIN.skipped), /30 minutes/);
  later(0.6);
  assert.match(String((await again.syncAllConnections('auto')).SimpleFIN.skipped), /just checked/);
  assert.equal(asked(), before);
  assert.equal((await again.syncAllConnections('button')).SimpleFIN.skipped, undefined);
  assert.equal(asked(), before + 1);

  // A warning about the allowance stops it for the day, and the next day it goes on.
  s.clock.now = new Date('2026-12-24T01:00:00Z');
  s.bank.problems = [problem('Close to your quota', { tooManyRequests: true })];
  await again.syncAllConnections('button');
  later(5);
  assert.match(String((await again.syncAllConnections('button')).SimpleFIN.skipped), /tomorrow/);
  s.bank.problems = [];
  s.clock.now = new Date('2026-12-25T01:00:00Z');
  assert.equal((await again.syncAllConnections('button')).SimpleFIN.skipped, undefined);
});

test('no more than 20 requests a day, however many times it fails', async () => {
  const s = setup();
  s.bank.accounts = [
    account('chk', {
      transactions: Array.from({ length: 24 }, (_, i) => tx(`t${i}`, addDays(TODAY, -30 * i), -1 - i)),
    }),
  ];
  s.clock.now = new Date(`${TODAY}T00:30:00Z`);
  await s.link();
  s.bank.fail = () => new SimplefinError('down');
  for (let i = 0; i < 22; i++) {
    s.clock.now = new Date(s.clock.now.getTime() + 61 * 60_000);
    await s.services.syncService.syncAllConnections('button');
  }
  assert.deepEqual(s.rows('SELECT requests_made FROM simplefin_links'), [{ requests_made: 20 }]);
  assert.equal(s.simplefin.queries.length, 20);
});

test('a brokerage or loan only shows its balance; saying what an account is moves it', async () => {
  const s = setup();
  s.bank.accounts = [
    account('ira', { name: 'Roth IRA', balance: 5000, transactions: [tx('buy', '2026-12-10', -500)] }),
    account('x9', { name: 'Everyday', balance: -20, transactions: [tx('shop', '2026-12-10', -20)] }),
  ];
  await s.link();
  assert.deepEqual(s.transactions(), []);
  const id = s.rows("SELECT account_id FROM accounts WHERE name = 'Everyday'")[0].account_id as string;
  const { simplefinAccountService } = s.services;

  const card = simplefinAccountService.setAccountKind(id, 'card');
  assert.deepEqual([card.type, card.balance_current], ['credit', 20]);
  await s.nextDay();
  assert.deepEqual(
    s.transactions().map((t) => t.name),
    ['SHOP'],
  );
  assert.equal(s.stores.accounts.getAccountById(id)?.type, 'credit', 'a sync leaves it alone');

  assert.throws(() => simplefinAccountService.setAccountKind(id, 'other'), /removes the 1 synced/);
  assert.equal(simplefinAccountService.setAccountKind(id, 'other', { removeTransactions: true }).balance_current, -20);
  assert.deepEqual(s.transactions(), []);
  assert.throws(() => simplefinAccountService.setAccountKind(id, 'constructor'), /kind must be one of/);
  assert.throws(() => simplefinAccountService.setAccountKind('nope', 'card'), /No such SimpleFIN account/);
});

test('what an account is, guessed from its name', () => {
  for (const [name, kind] of [
    ['Home Mortgage', 'mortgage'],
    ['Auto Loan', 'loan'],
    ['Roth IRA Savings', 'investment'],
    ['401(k) Plan', 'investment'],
    ['High Yield Savings', 'savings'],
    ['Platinum Visa', 'card'],
    ['Free Checking', 'checking'],
    ['Cardinal Account', 'other'],
    ['Miracle', 'other'],
  ]) {
    assert.equal(guessAccountKind(name), kind, name);
  }
});

test('a new token replaces the old one and keeps the accounts; removing it tells no one', async () => {
  const s = setup();
  s.bank.accounts = [account('chk', { transactions: [tx('a', '2026-12-20', -1)] })];
  await s.link();
  s.stores.links.setLinkError('simplefin', 'old');
  assert.deepEqual((await s.link()).sync, { added: 0, removed: 0 });
  assert.equal(s.rows('SELECT * FROM accounts').length, 1);
  assert.equal(s.stores.links.getLinkById('simplefin')?.last_error, null);

  const removed = await s.services.linkService.removeConnection('simplefin', OWNER_ID);
  assert.equal(removed?.plaid_notified, false);
  assert.deepEqual(s.rows('SELECT * FROM simplefin_accounts'), []);
  assert.deepEqual(s.plaid.calls, []);
});

test('a connection removed while SimpleFIN answers does not come back', async () => {
  const s = setup();
  s.bank.accounts = [account('chk')];
  s.bank.fail = () => {
    s.stores.links.deleteLink('simplefin');
    return null;
  };
  assert.deepEqual((await s.link()).sync, { removed: true });
  assert.deepEqual(s.rows('SELECT * FROM accounts'), []);
});

test('each bank counts from the day it was first seen, or its first transaction if that is earlier', async () => {
  const s = setup();
  s.bank.accounts = [
    account('chk', { transactions: [tx('a', '2026-08-03', -1), tx('b', '2026-12-03', -1)] }),
    account('visa', { connId: 'c2', name: 'Visa' }),
  ];
  await s.link();
  const starts = () =>
    s.stores.reports.budget
      .getHistoryStarts()
      .map((h) => h.first_date)
      .sort();
  assert.deepEqual(starts(), ['2026-08-03']);
  // A card not used for months has been there since it was linked, even at a bank of the same name.
  s.clock.now = new Date('2027-03-10T20:00:00Z');
  s.bank.accounts[1].transactions = [tx('c', '2027-03-09', -1)];
  await s.nextDay();
  assert.deepEqual(starts(), ['2026-08-03', TODAY]);
});

// A pending diner charge you put a note and a category on.
async function withEditedPending() {
  const s = setup();
  s.bank.accounts = [account('chk', { transactions: [pendingTx('p1', '2026-12-21', -40, 'DINER')] })];
  await s.link();
  const [{ transaction_id: id }] = s.rows('SELECT transaction_id FROM transactions');
  s.db.prepare("INSERT INTO transaction_notes (transaction_id, note) VALUES (?, 'Birthday')").run(id as string);
  return {
    ...s,
    send: (...transactions: SimplefinTransaction[]) => (s.bank.accounts[0].transactions = transactions),
    notes: () =>
      s.rows(`SELECT t.name, t.amount, t.pending, n.note FROM transactions t
        LEFT JOIN transaction_notes n USING (transaction_id) ORDER BY t.pending, t.amount`),
  };
}
const posted = { name: 'DINER', amount: 40, pending: 0, note: 'Birthday' };

test('what you set on a pending charge survives both being listed, or neither, for a day', async () => {
  const both = await withEditedPending();
  both.send(pendingTx('p1', '2026-12-21', -40, 'DINER'), tx('x1', '2026-12-22', -40, { description: 'DINER' }));
  await both.nextDay();
  both.send(tx('x1', '2026-12-22', -40, { description: 'DINER' }));
  await both.nextDay();
  assert.deepEqual(both.notes(), [posted]);

  const neither = await withEditedPending();
  neither.send();
  await neither.nextDay();
  assert.deepEqual(neither.notes(), [{ ...posted, pending: 1 }], 'kept while its posted one may still come');
  neither.send(tx('x1', '2026-12-23', -40, { description: 'DINER' }));
  await neither.nextDay();
  assert.deepEqual(neither.notes(), [posted]);

  const dropped = await withEditedPending();
  dropped.send();
  dropped.clock.now = new Date('2027-01-02T20:00:00Z');
  await dropped.nextDay();
  assert.deepEqual(dropped.notes(), [], 'but not forever');
});

test('what you set on a pending charge never goes to a charge that was there before, or to a later look-alike', async () => {
  // The same shop two days earlier, and another of the same amount: neither is this one.
  const s = setup();
  const before = [
    tx('c1', '2026-12-19', -40, { description: 'DINER' }),
    tx('n1', '2026-12-19', -40, { description: 'NETFLIX' }),
    tx('t1', '2026-12-20', -46, { description: 'DINER' }),
  ];
  const diner = pendingTx('p1', '2026-12-21', -40, 'DINER');
  s.bank.accounts = [account('chk', { transactions: [...before, diner] })];
  await s.link();
  s.db.exec(
    "INSERT INTO transaction_notes (transaction_id, note) SELECT transaction_id, 'Birthday' FROM transactions WHERE pending = 1",
  );
  const noted = () =>
    s.rows('SELECT t.name, t.date, t.pending FROM transactions t JOIN transaction_notes USING (transaction_id)');
  s.bank.problems = [problem('Something went wrong')];
  s.bank.accounts[0].transactions = before;
  await s.nextDay();
  s.bank.problems = [];
  await s.nextDay();
  assert.deepEqual(noted(), [{ name: 'DINER', date: '2026-12-21', pending: 1 }]);

  // Both listed for a day, then another charge of the same amount comes as the pending one goes.
  const both = await withEditedPending();
  const post = tx('x1', '2026-12-22', -40, { description: 'DINER' });
  both.send(pendingTx('p1', '2026-12-21', -40, 'DINER'), post);
  await both.nextDay();
  both.db.exec("UPDATE transactions SET category_id = 1, category_source = 'user' WHERE pending = 0");
  both.send(post, tx('h', '2026-12-23', -40, { description: 'HARDWARE' }));
  await both.nextDay();
  assert.deepEqual(both.notes(), [posted, { ...posted, name: 'HARDWARE', note: null }]);
});

test('a pending charge and its posted one that both came in at once are known to be one', async () => {
  const s = setup();
  const post = tx('x1', '2026-12-22', -40, { description: 'DINER' });
  s.bank.accounts = [account('chk', { transactions: [pendingTx('p1', '2026-12-21', -40, 'DINER'), post] })];
  await s.link();
  s.db.exec(
    "INSERT INTO transaction_notes (transaction_id, note) SELECT transaction_id, 'Birthday' FROM transactions WHERE pending = 1",
  );
  s.bank.accounts[0].transactions = [post, tx('h', '2026-12-23', -40, { description: 'HARDWARE' })];
  await s.nextDay();
  assert.deepEqual(s.rows('SELECT t.name FROM transactions t JOIN transaction_notes USING (transaction_id)'), [
    { name: 'DINER' },
  ]);
});

test('accounts linked together: one whose history fails does not hold up the other', async () => {
  const s = setup();
  s.bank.accounts = [
    account('bad'),
    account('sav', { connId: 'c2', name: 'Savings', transactions: [tx('old', '2025-06-01', -1)] }),
  ];
  s.bank.fail = (q) => (q.accountIds?.includes('bad') ? new SimplefinError('history is down') : null);
  assert.equal((await s.link()).sync.error, 'history is down');
  assert.equal(s.transactions().length, 1);
});

test('a problem with everything at once deletes no pending charge and skips no days', async () => {
  const s = await withEditedPending();
  s.db.exec('DELETE FROM transaction_notes');
  s.bank.problems = [problem('Something went wrong')];
  s.send();
  await s.nextDay();
  assert.equal(s.transactions().length, 1);
  assert.deepEqual(s.rows('SELECT synced_through FROM simplefin_accounts'), [{ synced_through: TODAY }]);
});

test('a bank back after a long outage gets what it missed, past an empty stretch', async () => {
  const s = setup();
  s.bank.accounts = [account('chk')];
  await s.link();
  s.clock.now = new Date('2027-07-15T20:00:00Z');
  s.bank.accounts[0].transactions = [tx('missed', '2026-12-29', -500)];
  await s.nextDay();
  assert.deepEqual(
    s.transactions().map((t) => t.name),
    ['MISSED'],
  );
});

test('a split still adds up when its charge posts under the same id with a tip', async () => {
  const s = setup();
  s.bank.accounts = [account('chk', { transactions: [pendingTx('p1', '2026-12-21', -40)] })];
  await s.link();
  const [{ transaction_id: id }] = s.rows('SELECT transaction_id FROM transactions');
  const add = s.db.prepare(`INSERT INTO transaction_splits (transaction_id, category_id, amount, sort_order)
    VALUES (?, (SELECT MIN(id) FROM categories), ?, ?)`);
  add.run(id as string, 30, 0);
  add.run(id as string, 10, 1);
  s.bank.accounts[0].transactions = [tx('p1', '2026-12-22', -48)];
  await s.nextDay();
  assert.deepEqual(s.rows('SELECT amount FROM transaction_splits ORDER BY sort_order'), [
    { amount: 36 },
    { amount: 12 },
  ]);
});

test('one account whose history fails does not hold up the others', async () => {
  const s = setup();
  s.bank.accounts = [account('bad')];
  s.bank.fail = (q) => (q.accountIds?.includes('bad') ? new SimplefinError('history is down') : null);
  await s.link();
  s.bank.accounts.push(account('sav', { connId: 'c2', name: 'Savings', transactions: [tx('old', '2026-06-01', -1)] }));
  s.clock.now = new Date('2026-12-23T20:00:00Z');
  const result = await s.nextDay();
  assert.equal(result.error, 'history is down');
  assert.equal(s.stores.links.getLinkById('simplefin')?.last_error, 'history is down');
  assert.deepEqual(
    s.transactions().map((t) => t.name),
    ['OLD'],
  );
});

test('an answer to a login that was removed and linked again meanwhile is thrown away', async () => {
  const s = setup();
  s.bank.accounts = [account('old', { name: 'Old Checking' })];
  await s.link();
  // Removed and linked again, with another token, while the request is out.
  s.bank.fail = () => {
    s.stores.links.deleteLink('simplefin');
    s.stores.links.upsertLink({
      item_id: 'simplefin',
      access_token_enc: 'another token',
      institution_id: null,
      institution_name: 'SimpleFIN',
      kind: 'bank',
      linked_by: null,
      provider: 'simplefin',
    });
    return null;
  };
  assert.deepEqual(await s.nextDay(), { removed: true });
  assert.deepEqual(s.rows('SELECT name FROM accounts'), []);
});

test('the same account twice, and a pasted token on a used-up day, do no harm', async () => {
  const s = setup();
  s.bank.accounts = [account('chk'), account('chk')];
  assert.deepEqual((await s.link()).sync, { added: 0, removed: 0 });
  const made = () => s.rows('SELECT requests_made FROM simplefin_links')[0].requests_made;
  assert.equal(made(), 17);
  await s.link();
  assert.equal(made(), 18, 'a new token keeps the count');
  s.db.prepare('UPDATE simplefin_links SET requests_made = 20').run();
  assert.match(String((await s.link()).sync.skipped), /tomorrow/);
});

test('matching hundreds of charges at one merchant is quick', () => {
  const many = (prefix: string, amount: number) =>
    Array.from({ length: 500 }, (_, i) => ({
      transaction_id: prefix + i,
      date: TODAY,
      authorized_date: null,
      amount,
      name: 'DINER',
      pending: 0,
    }));
  const started = performance.now();
  assert.deepEqual(matchReplacedCharges({ gone: many('p', 10), arrived: many('x', 11), earlier: many('e', 10) }), []);
  assert.ok(performance.now() - started < 5000);
});

test('a paycheck, groceries and a paid card add up as with Plaid; an unknown deposit is no refund', async () => {
  const s = setup();
  s.bank.accounts = [
    account('chk', {
      transactions: [
        tx('p', '2026-12-20', 3000, { description: 'ACME PAYROLL' }),
        tx('c', '2026-12-20', -500, { description: 'CHASE CREDIT CRD AUTOPAY' }),
        tx('d', '2026-12-21', 80, { description: 'MOBILE DEPOSIT' }),
      ],
    }),
    account('visa', {
      name: 'Visa',
      transactions: [
        tx('g', '2026-12-20', -200, { description: 'KING SOOPERS #12' }),
        tx('t', '2026-12-20', 500, { description: 'PAYMENT THANK YOU' }),
        tx('r', '2026-12-21', 30, { description: 'TARGET 1234' }),
      ],
    }),
  ];
  await s.link();
  assert.deepEqual(
    s.rows(`SELECT c.kind, SUM(t.amount) AS total FROM transactions t JOIN categories c ON c.id = t.category_id
      WHERE t.name != 'MOBILE DEPOSIT' GROUP BY c.kind ORDER BY c.kind`),
    [
      { kind: 'expense', total: 170 },
      { kind: 'income', total: -3000 },
      { kind: 'transfer', total: 0 },
    ],
  );
  assert.deepEqual(
    s.stores.reports.alerts.getRefundsSince(10, '2026-12-19').map((t) => t.merchant_name),
    ['Target'],
  );
});

// Checking at First Bank, linked with two transactions, then sent under new ids after a new sign-in.
const past = [tx('a', '2026-12-10', -5, { description: 'COFFEE' }), tx('b', '2026-12-11', -80)];
async function withReconnected() {
  const s = setup();
  s.bank.accounts = [account('chk', { transactions: past }), account('sav', { name: 'Savings', balance: 7 })];
  await s.link();
  s.db.exec("UPDATE transactions SET category_id = 1, category_source = 'user' WHERE name = 'COFFEE'");
  s.bank.accounts = [
    account('chk2', {
      connId: 'c9',
      bankName: 'FIRST BANK',
      balance: 60,
      transactions: [
        ...past.map((t) => ({ ...t, id: `new-${t.id}` })),
        // Two the same day and amount, of which one was here.
        tx('a2', '2026-12-10', -5, { description: 'COFFEE' }),
        tx('c', '2026-12-23', -40),
      ],
    }),
    s.bank.accounts[1],
  ];
  await s.nextDay();
  return { ...s, held: () => s.services.simplefinAccountService.getHeldAccounts(OWNER_ID) };
}

test('an account that comes back under new ids waits, and carries on with its history when it is the same', async () => {
  const s = await withReconnected();
  assert.equal(s.rows('SELECT * FROM accounts').length, 2, 'not added as another one');
  const [held] = s.held();
  assert.deepEqual([held.name, held.balance, held.choices.map((c) => c.name)], ['Checking', 60, ['Checking']]);
  await s.nextDay();
  assert.equal(s.held().length, 1, 'still waiting');

  const sync = await s.services.simplefinAccountService.answerHeldAccount(
    held.held_id,
    held.choices[0].account_id,
    OWNER_ID,
  );
  assert.equal(sync.added, 2);
  assert.deepEqual(s.held(), []);
  assert.deepEqual(s.rows("SELECT balance_current FROM accounts WHERE name = 'Checking'"), [{ balance_current: 60 }]);
  await s.nextDay();
  assert.deepEqual(
    s.transactions().map((t) => [t.name, t.date]),
    [
      ['COFFEE', '2026-12-10'],
      ['COFFEE', '2026-12-10'],
      ['B', '2026-12-11'],
      ['C', '2026-12-23'],
    ],
  );
  assert.equal(s.rows("SELECT * FROM transactions WHERE category_source = 'user'").length, 1);
});

test('an account that waits and is another one is added; the one that stopped can be removed', async () => {
  const s = await withReconnected();
  const { simplefinAccountService } = s.services;
  const [held] = s.held();
  const [sav] = s.rows("SELECT account_id FROM accounts WHERE name = 'Savings'");
  await assert.rejects(
    simplefinAccountService.answerHeldAccount(held.held_id, sav.account_id as string, OWNER_ID),
    /accounts it can be/,
  );
  await simplefinAccountService.answerHeldAccount(held.held_id, null, OWNER_ID);
  assert.deepEqual(s.held(), []);
  assert.equal(s.rows('SELECT * FROM accounts').length, 3);
  await assert.rejects(simplefinAccountService.answerHeldAccount(held.held_id, null, OWNER_ID), /isn't waiting/);

  assert.throws(() => simplefinAccountService.removeMissingAccount(sav.account_id as string, TODAY), /still sends/);
  simplefinAccountService.removeMissingAccount(held.choices[0].account_id, '2026-12-25');
  assert.equal(s.rows('SELECT * FROM accounts').length, 2);
  assert.deepEqual(s.rows("SELECT net_worth FROM net_worth_snapshots WHERE date = '2026-12-25'"), [{ net_worth: 67 }]);

  // Its first ids are free again and may come back as an account.
  s.bank.accounts.push(account('chk', { name: 'Old Checking' }));
  await s.nextDay();
  assert.equal(s.rows('SELECT * FROM accounts').length, 3);
});

test('a new account is added right away at a bank where all the others still come', async () => {
  const s = setup();
  s.bank.accounts = [account('chk')];
  await s.link();
  s.bank.accounts.push(account('sav', { name: 'Savings' }), account('x', { connId: 'c2', bankName: 'Second Bank' }));
  await s.nextDay();
  assert.equal(s.rows('SELECT * FROM accounts').length, 3);
});

test('the first ids of an account with new ones stay out while it comes, and are asked about once it stops', async () => {
  const s = await withReconnected();
  const [held] = s.held();
  await s.services.simplefinAccountService.answerHeldAccount(held.held_id, held.choices[0].account_id, OWNER_ID);
  const total = s.transactions().length;
  const [replacement] = s.bank.accounts;
  const first = account('chk', { transactions: past });
  s.bank.accounts.push(first);
  // Working again, during a general problem, and failing.
  for (const problems of [[], [problem('Busy')], [problem('Sign in again', { connId: 'c1' })], []]) {
    s.bank.problems = problems;
    await s.nextDay();
    assert.deepEqual([s.held(), s.rows('SELECT * FROM accounts').length], [[], 2]);
    assert.equal(s.transactions().length, total);
  }
  s.bank.accounts = s.bank.accounts.filter((a) => a !== replacement);
  await s.nextDay();
  const [again] = s.held();
  assert.deepEqual(
    again.choices.map((c) => c.account_id),
    [held.choices[0].account_id],
  );
  await s.services.simplefinAccountService.answerHeldAccount(again.held_id, again.choices[0].account_id, OWNER_ID);
  assert.deepEqual([s.held(), s.rows('SELECT * FROM accounts').length], [[], 2]);
  assert.equal(s.transactions().length, total);
});

test('an account keeps waiting when the one it can be works again', async () => {
  for (const first of [problem('Sign in again', { connId: 'c1' }), problem('Something went wrong')]) {
    const s = setup();
    s.bank.accounts = [account('chk')];
    await s.link();
    s.bank.problems = [first];
    s.bank.accounts.push(account('chk2', { connId: 'c9' }));
    await s.nextDay();
    s.bank.problems = [];
    await s.nextDay();
    const { simplefinAccountService } = s.services;
    const [held] = simplefinAccountService.getHeldAccounts(OWNER_ID);
    assert.equal(s.rows('SELECT * FROM accounts').length, 1);
    await simplefinAccountService.answerHeldAccount(held.held_id, held.choices[0].account_id, OWNER_ID);
    await s.nextDay();
    assert.equal(s.rows('SELECT * FROM accounts').length, 1);
    assert.deepEqual(simplefinAccountService.getHeldAccounts(OWNER_ID), []);
  }
});

test('an account keeps waiting while SimpleFIN leaves it out of an answer', async () => {
  const s = setup();
  s.bank.accounts = [account('chk')];
  await s.link();
  const [first] = s.bank.accounts;
  const second = account('chk2', { connId: 'c9' });
  s.bank.accounts = [second];
  await s.nextDay();
  s.bank.accounts = [first];
  await s.nextDay();
  s.bank.accounts = [first, second];
  await s.nextDay();
  assert.equal(s.services.simplefinAccountService.getHeldAccounts(OWNER_ID).length, 1);
  assert.equal(s.rows('SELECT * FROM accounts').length, 1);
});

test('the question about first ids goes when the account that has new ones works again', async () => {
  const s = await withReconnected();
  const [held] = s.held();
  await s.services.simplefinAccountService.answerHeldAccount(held.held_id, held.choices[0].account_id, OWNER_ID);
  const all = [...s.bank.accounts, account('chk')];
  s.bank.accounts = all.slice(1);
  await s.nextDay();
  assert.equal(s.held().length, 1);
  s.bank.accounts = all;
  await s.nextDay();
  assert.deepEqual([s.held(), s.rows('SELECT * FROM accounts').length], [[], 2]);
});

test('of two accounts with one name, the one that was answered is not offered for the other', async () => {
  const s = setup();
  s.bank.accounts = [account('one'), account('two', { balance: 5 })];
  await s.link();
  s.bank.accounts = [account('new1', { connId: 'c9' }), account('new2', { connId: 'c9', balance: 5 })];
  await s.nextDay();
  const { simplefinAccountService } = s.services;
  const answer = async (balance: number) => {
    const held = simplefinAccountService.getHeldAccounts(OWNER_ID).find((h) => h.balance === balance)!;
    const choice = held.choices.find((c) => c.balance_current === balance)!;
    await simplefinAccountService.answerHeldAccount(held.held_id, choice.account_id, OWNER_ID);
  };
  await answer(100);
  const [other] = simplefinAccountService.getHeldAccounts(OWNER_ID);
  assert.deepEqual(
    other.choices.map((c) => c.balance_current),
    [5],
  );
  await answer(5);
  assert.deepEqual(
    s.rows('SELECT balance_current FROM accounts ORDER BY 1').map((a) => a.balance_current),
    [5, 100],
  );
});

test('an account that got new ids once can get new ones again, with another account at its bank', async () => {
  const s = await withReconnected();
  const { simplefinAccountService } = s.services;
  const [held] = s.held();
  await simplefinAccountService.answerHeldAccount(held.held_id, held.choices[0].account_id, OWNER_ID);
  s.bank.problems = [problem('Sign in again', { connId: 'c9' })];
  s.bank.accounts.push(account('chk3', { connId: 'c10', bankName: 'First Bank' }));
  await s.nextDay();
  s.bank.problems = [];
  await s.nextDay();
  const [again] = s.held();
  assert.ok(again.choices.some((c) => c.account_id === held.choices[0].account_id));
});

test('after an account got new ids, a corrected day adds nothing twice, and another shop is another charge', async () => {
  const s = await withReconnected();
  const [held] = s.held();
  await s.services.simplefinAccountService.answerHeldAccount(held.held_id, held.choices[0].account_id, OWNER_ID);
  const total = s.transactions().length;
  const list = s.bank.accounts[0].transactions!;
  // The bank moves one by a day, and another is made on the same day for the same amount elsewhere.
  s.bank.accounts[0].transactions = [
    tx('shell', '2026-12-11', -80, { description: 'SHELL OIL' }),
    ...list.map((t) => (t.id === 'new-b' ? { ...t, postedAt: seconds('2026-12-12') } : t)),
  ];
  await s.nextDay();
  assert.equal(s.transactions().length, total + 1);
  assert.deepEqual(
    s
      .transactions()
      .filter((t) => t.amount === 80)
      .map((t) => [t.name, t.date]),
    [
      ['SHELL OIL', '2026-12-11'],
      ['B', '2026-12-12'],
    ],
  );
});

test('a bank that fails under its old ids and works under new ones is asked about, then left out', async () => {
  const s = setup();
  s.bank.accounts = [account('chk', { transactions: [tx('a', '2026-12-10', -5)] })];
  await s.link();
  const old = s.bank.accounts[0];
  s.bank.problems = [problem('Sign in again', { connId: 'c1' })];
  s.bank.accounts = [
    old,
    account('chk2', {
      connId: 'c9',
      bankName: 'First Bank, N.A.',
      transactions: [tx('n', '2026-12-10', -5, { description: 'A' })],
    }),
  ];
  await s.nextDay();
  const { simplefinAccountService } = s.services;
  const [held] = simplefinAccountService.getHeldAccounts(OWNER_ID);
  assert.equal(held.choices.length, 1);
  await simplefinAccountService.answerHeldAccount(held.held_id, held.choices[0].account_id, OWNER_ID);
  await s.nextDay();
  assert.deepEqual(simplefinAccountService.getHeldAccounts(OWNER_ID), []);
  assert.equal(s.rows('SELECT * FROM accounts').length, 1);
  assert.equal(s.transactions().length, 1);
});

test('the answer can be given while SimpleFIN has a general problem, and is kept until the account is sent', async () => {
  const s = setup();
  s.bank.accounts = [account('chk')];
  await s.link();
  s.bank.problems = [problem('Something went wrong')];
  s.bank.accounts = [account('chk2', { connId: 'c9' })];
  await s.nextDay();
  const { simplefinAccountService } = s.services;
  const [held] = simplefinAccountService.getHeldAccounts(OWNER_ID);
  assert.equal(held.choices.length, 1);
  s.bank.accounts = [];
  await simplefinAccountService.answerHeldAccount(held.held_id, null, OWNER_ID);
  s.bank.accounts = [account('chk2', { connId: 'c9' })];
  await s.nextDay();
  assert.deepEqual(simplefinAccountService.getHeldAccounts(OWNER_ID), []);
  assert.equal(s.rows('SELECT * FROM accounts').length, 2);
});

test("the log names a failed sync once, and never repeats SimpleFIN's own words", async () => {
  const s = setup();
  s.bank.accounts = [account('chk')];
  await s.link();
  assert.deepEqual(s.logService.lines, []);
  s.bank.problems = [problem('Checking balance $1234.56 is stale', { connId: 'c1' })];
  await s.nextDay();
  assert.deepEqual(s.logService.lines, [
    { level: 'warning', message: 'SimpleFIN synced with a problem. Settings > Accounts says which.' },
  ]);
  s.bank.fail = () => new SimplefinError("Couldn't reach SimpleFIN. Try again later.");
  await s.nextDay();
  assert.deepEqual(s.logService.lines.slice(1), [
    { level: 'warning', message: "Syncing SimpleFIN failed: Couldn't reach SimpleFIN. Try again later." },
  ]);
});

test("SimpleFIN's copy of an imported charge and payment keeps what someone owes you and what they paid", async () => {
  const s = setup();
  s.bank.accounts = [account('chk')];
  await s.link();
  s.db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount, import_source)
    SELECT 'dinner', account_id, '2026-12-19', 'Dinner', 120, 'ofx' FROM accounts
    UNION ALL SELECT 'zelle', account_id, '2026-12-20', 'Zelle', -90, 'ofx' FROM accounts`);
  const [{ id: dining }] = s.rows("SELECT id FROM categories WHERE name = 'Dining Out'");
  const [sam] = s.services.splitService
    .saveSplits('dinner', [
      { category_id: dining, amount: 90, owed_by: 'Sam' },
      { category_id: dining, amount: 30 },
    ])
    .filter((p) => p.owed_by);
  s.services.paybackService.addPayback(sam.id, { transaction_id: 'zelle' }, TODAY);

  s.bank.accounts = [
    account('chk', { transactions: [tx('dinner', '2026-12-20', -120), tx('zelle', '2026-12-20', 90)] }),
  ];
  await s.nextDay();
  assert.equal(s.transactions().length, 2);
  assert.deepEqual(
    s.rows('SELECT p.split_id, t.name, t.import_source FROM paybacks p JOIN transactions t USING (transaction_id)'),
    [{ split_id: sam.id, name: 'ZELLE', import_source: null }],
  );
  assert.equal(s.stores.reports.owed.getOwedPart(sam.id)?.remaining, 0);
});
