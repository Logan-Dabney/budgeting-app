// Who owes whom between the people who share the app (issue #131).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { encrypt } from '../../src/utils/crypto.ts';
import type { LinkRow } from '../../src/db/types/link.ts';
import { plaidClient } from '../../src/clients/plaid/plaid-client.ts';
import { openDatabase } from '../../src/db/index.ts';
import { buildTestWiring, OWNER_ID } from '../wiring.ts';

const ALEX = 1;
const SAM = 2;
const KIM = 3;
const TODAY = '2026-12-20';

function setUp() {
  const db = openDatabase(':memory:');
  const { stores, services } = buildTestWiring(db);
  db.exec(`UPDATE people SET name = 'Alex';
    INSERT INTO people (name, role, passcode_hash) VALUES ('Sam', 'member', 'h'), ('Kim', 'member', 'h');
    INSERT INTO items (item_id, access_token_enc, linked_by) VALUES ('bank', 'x', 1);
    INSERT INTO accounts (account_id, item_id, name, type, person_id) VALUES
      ('alex', 'bank', 'Alex card', 'credit', 1), ('sam', 'bank', 'Sam card', 'credit', 2),
      ('joint', 'bank', 'Joint', 'depository', NULL);`);
  const category = (name: string) =>
    (db.prepare('SELECT id FROM categories WHERE name = ?').get(name) as { id: number }).id;
  const add = (id: string, amount: number, account = 'alex', { pending = 0, name = id, day = '2026-12-10' } = {}) =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, amount, pending, category_id, category_source)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'plaid')`,
      )
      .run(id, account, day, name, amount, pending, category('Dining Out'));
  const shared = services.sharedCostService;
  /** What the second owes the first. */
  const owes = (a = ALEX, b = SAM) => shared.getBalances(a).find((x) => x.person_id === b)!.balance;
  return { db, stores, services, shared, category, add, owes };
}

test('half, all or an amount of a charge: whoever’s account it is on paid, seen from either side', () => {
  const { shared, add, owes, services } = setUp();
  add('dinner', 45.01);
  add('gas', 30, 'sam');
  add('shoes', 80);
  assert.deepEqual(shared.setShare('dinner', ALEX, { person_id: SAM, percent: 50 }).share, {
    paid_by: ALEX,
    owed_by: SAM,
    percent: 50,
    fixed_amount: null,
    amount: 22.5, // the odd cent stays with who paid
  });
  assert.equal(owes(), 22.5);
  assert.equal(owes(SAM, ALEX), -22.5);
  // Alex says it, but Sam paid.
  shared.setShare('gas', ALEX, { person_id: SAM, percent: 100 });
  assert.equal(owes(), -7.5);
  shared.setShare('shoes', SAM, { person_id: ALEX, amount: 19.99 });
  assert.equal(owes(), 12.49);
  // Sharing it again replaces how; null stops.
  shared.setShare('shoes', ALEX, { person_id: SAM, amount: 500 });
  assert.equal(owes(), 72.5, 'never more than the charge');
  assert.deepEqual(shared.setShare('shoes', ALEX, { person_id: null }), {
    share: null,
    before: {
      transaction_id: 'shoes',
      share: { paid_by: ALEX, owed_by: SAM, percent: null, fixed_amount: 500, amount: 80 },
    },
  });
  assert.equal(owes(), -7.5);

  const rows = services.transactionService.getTransactions({}, OWNER_ID);
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.transaction_id, r.share?.amount ?? null])), {
    dinner: 22.5,
    gas: 30,
    shoes: null,
  });
  assert.deepEqual(
    shared.getEntries(SAM, '1').map((e) => [e.name, e.paid_by, e.amount]),
    [
      ['gas', SAM, 30],
      ['dinner', ALEX, -22.5],
    ],
  );
});

test('what can’t be shared, and by whom', () => {
  const { shared, add, category, db } = setUp();
  add('dinner', 40);
  add('groceries', 40, 'joint');
  add('payment', 40);
  db.prepare("UPDATE transactions SET category_id = ? WHERE transaction_id = 'payment'").run(category('Transfers'));
  const refused = (id: string, who: number, body: object, message: RegExp, status = 400) =>
    assert.throws(() => shared.setShare(id, who, body as Record<string, unknown>), { status, message });
  refused('groceries', ALEX, { person_id: SAM, percent: 50 }, /everyone’s/);
  refused('payment', ALEX, { person_id: SAM, percent: 50 }, /Only spending/);
  refused('gone', ALEX, { person_id: SAM, percent: 50 }, /Not found/, 404);
  refused('dinner', SAM, { person_id: KIM, percent: 50 }, /one of you two/);
  for (const person_id of [ALEX, 99, '2', undefined]) refused('dinner', ALEX, { person_id, percent: 50 }, /Unknown/);
  for (const percent of [0, 101, 12.5, '50']) refused('dinner', ALEX, { person_id: SAM, percent }, /percent/);
  for (const amount of [0, -5, 'x', null, Infinity]) refused('dinner', ALEX, { person_id: SAM, amount }, /how much/);
  refused('dinner', ALEX, { person_id: SAM, percent: 50, amount: 5 }, /how much/);
  // Someone who isn't in it can't stop it either.
  shared.setShare('dinner', ALEX, { person_id: SAM, percent: 50 });
  refused('dinner', KIM, { person_id: null }, /Not found/, 404);
  refused('dinner', KIM, { person_id: ALEX, percent: 50 }, /Two others/);
  assert.equal(shared.setShareOfOne('dinner', KIM, { person_id: ALEX, part: 'all' }), false);
  assert.throws(() => shared.getEntries(ALEX, '1'), { status: 404 });

  // An account that became everyone's: what was shared before can still change.
  db.exec("UPDATE accounts SET person_id = NULL WHERE account_id = 'alex'");
  assert.equal(shared.setShare('dinner', SAM, { person_id: ALEX, percent: 25 }).share?.paid_by, ALEX);
});

test('only the household’s part is shared, and a refund takes its part back', () => {
  const { shared, add, category, owes, services } = setUp();
  const dining = category('Dining Out');
  add('dinner', 120);
  shared.setShare('dinner', ALEX, { person_id: SAM, percent: 50 });
  assert.equal(owes(), 60);
  // A friend owes 30 of it.
  const parts = services.splitService.saveSplits('dinner', [
    { category_id: dining, amount: 90 },
    { category_id: dining, amount: 30, owed_by: 'Friend' },
  ]);
  assert.equal(owes(), 45);
  // The friend never pays, or pays 10 of it: the rest is the household's after all.
  const friend = parts[1].id;
  services.paybackService.addPayback(friend, { cash: true, amount: 10 }, TODAY);
  assert.equal(owes(), 45, 'still expected');
  services.paybackService.setOwedClosed(friend, true, TODAY);
  assert.equal(owes(), 55);
  services.paybackService.setOwedClosed(friend, false, TODAY);
  assert.equal(owes(), 45);

  add('refund', -20);
  assert.equal(shared.setShare('refund', ALEX, { person_id: SAM, percent: 50 }).share?.amount, -10);
  assert.equal(owes(), 35);
  assert.equal(shared.setShare('refund', ALEX, { person_id: SAM, amount: 5 }).share?.amount, -5);
  assert.equal(owes(), 40);
});

/** A bank sync that brings these charges on Alex's card and removes others. */
async function syncBank(
  db: ReturnType<typeof openDatabase>,
  added: { transaction_id: string; amount: number; name: string; pending_transaction_id?: string }[],
  removed: string[] = [],
  modified: typeof added = [],
) {
  const encryptionKey = randomBytes(32);
  db.prepare('UPDATE items SET access_token_enc = ?').run(encrypt('access', encryptionKey));
  const toCharge = (t: object) => ({ account_id: 'alex', date: '2026-12-11', pending: false, ...t });
  const plaid = {
    transactionsSync: async () => ({
      data: {
        added: added.map(toCharge),
        modified: modified.map(toCharge),
        removed: removed.map((transaction_id) => ({ transaction_id })),
        has_more: false,
        next_cursor: 'next',
        accounts: [],
      },
    }),
    accountsGet: async () => ({ data: { accounts: [] } }),
    liabilitiesGet: async () => {
      throw Object.assign(new Error('no'), { response: { data: { error_code: 'PRODUCTS_NOT_SUPPORTED' } } });
    },
  };
  const { syncService } = buildTestWiring(db, {
    plaid: plaidClient(plaid as never),
    config: { encryptionKey },
  } as never).services;
  await syncService.syncConnection(db.prepare('SELECT * FROM items').get() as LinkRow, 'auto');
}

test('a share follows its charge: a tip, the posted copy, an import’s bank copy; a pending one that never posts goes', async () => {
  const { shared, add, owes, db, stores } = setUp();
  add('pending', 40, 'alex', { pending: 1 });
  add('fixed', 40, 'alex', { pending: 1 });
  add('dropped', 100, 'alex', { pending: 1 });
  add('changed', 10);
  add('imported', 21, 'alex', { name: 'Market' });
  db.exec("UPDATE transactions SET import_source = 'csv' WHERE transaction_id = 'imported'");
  shared.setShare('pending', ALEX, { person_id: SAM, percent: 50 });
  shared.setShare('fixed', ALEX, { person_id: SAM, amount: 30 });
  shared.setShare('dropped', ALEX, { person_id: SAM, percent: 100 });
  shared.setShare('changed', ALEX, { person_id: SAM, percent: 50 });
  shared.setShare('imported', ALEX, { person_id: SAM, percent: 100 });
  assert.equal(owes(), 176);
  await syncBank(
    db,
    [
      { transaction_id: 'posted', pending_transaction_id: 'pending', amount: 50, name: 'Bistro' }, // with a tip
      { transaction_id: 'less', pending_transaction_id: 'fixed', amount: 20, name: 'Hotel' }, // less than was typed
      { transaction_id: 'bank', amount: 21, name: 'Market' },
    ],
    ['pending', 'fixed', 'dropped'],
    [{ transaction_id: 'changed', amount: 12, name: 'Changed' }],
  );
  const amounts = Object.fromEntries(shared.getEntries(ALEX, SAM).map((e) => [e.transaction_id, e.amount]));
  assert.deepEqual(amounts, { posted: 25, less: 20, bank: 21, changed: 6 });
  assert.equal(shared.getSharesOfTransactions(['less']).get('less')?.fixed_amount, 30);

  // The bank is unlinked: what Sam owes stays, under the charge's name, and can still be taken off.
  stores.links.deleteLink('bank');
  assert.equal(owes(), 72);
  const [entry] = shared.getEntries(ALEX, SAM).filter((e) => e.name === 'Bistro');
  assert.deepEqual([entry.transaction_id, entry.amount], [null, 25]);
  assert.throws(() => shared.deleteSharedCost(KIM, entry.id), { status: 404 });
  shared.deleteSharedCost(SAM, entry.id);
  assert.equal(owes(), 47);
});

test('settling up: all of it or a part, whoever owes is who paid, and it can be taken back', () => {
  const { shared, add, owes } = setUp();
  add('dinner', 100);
  shared.setShare('dinner', ALEX, { person_id: SAM, percent: 50 });
  const pay = (who: number, other: number, body?: object) =>
    shared.addPayment(who, String(other), { from_id: owes(ALEX, SAM) > 0 ? SAM : ALEX, ...body }, TODAY);
  for (const body of [{ amount: 0 }, { amount: -1 }, { amount: 'x' }, { amount: 50.01 }, { paid_on: '2026-12-21' }])
    assert.throws(() => pay(ALEX, SAM, body), { status: 400 });
  // Sam records it too.
  pay(SAM, ALEX, { amount: 20, paid_on: '2026-12-15' });
  assert.equal(owes(), 30);
  pay(ALEX, SAM);
  assert.equal(owes(), 0);
  assert.throws(() => pay(ALEX, SAM), { status: 400, message: /even/ });
  for (const from_id of [KIM, null, '2']) assert.throws(() => pay(ALEX, SAM, { from_id }), { status: 400 });
  assert.equal(shared.getBalances(ALEX)[0].used, true);
  assert.equal(shared.getBalances(ALEX)[1].used, false);

  const entries = shared.getEntries(ALEX, SAM);
  assert.deepEqual(
    entries.map((e) => [e.kind, e.date, e.paid_by, e.amount]),
    [
      ['payment', TODAY, SAM, -30],
      ['payment', '2026-12-15', SAM, -20],
      ['cost', '2026-12-10', ALEX, 50],
    ],
  );
  // Not shared after all: Sam paid too much, so Alex owes it back.
  shared.setShare('dinner', ALEX, { person_id: null });
  assert.equal(owes(), -50);
  pay(ALEX, SAM);
  assert.equal(owes(), 0);
  assert.throws(() => shared.deletePayment(KIM, entries[0].id), { status: 404 });
  const payment = shared.deletePayment(ALEX, entries[0].id);
  assert.deepEqual(payment, { from_id: SAM, to_id: ALEX, amount: 30, paid_on: TODAY });
  assert.equal(owes(), 30);
  // Undo, also when less is owed by now than was paid.
  add('refund', -20);
  shared.setShare('refund', ALEX, { person_id: SAM, percent: 100 });
  assert.throws(() => shared.restorePayment(KIM, payment, TODAY), { status: 400 });
  for (const bad of [{ amount: 0 }, { amount: '30' }, { paid_on: '2026-12-21' }, { to_id: SAM }, { from_id: 99 }])
    assert.throws(() => shared.restorePayment(ALEX, { ...payment, ...bad }, TODAY), { status: 400 });
  shared.restorePayment(ALEX, payment, TODAY);
  assert.equal(owes(), -20);
});

test('the usual split is each person’s part, applies from then on, and works for whoever paid', () => {
  const { shared, add, owes, services } = setUp();
  add('before', 100);
  add('mine', 100);
  add('theirs', 100, 'sam');
  add('joint', 100, 'joint');
  const share = (ids: string[], part: 'usual' | 'all') =>
    services.transactionService.changeTransactions({ ids, share: { person_id: SAM, part } }, ALEX);
  share(['before'], 'usual');
  assert.equal(owes(), 50);
  for (const percent of [0, 100, 40.5, '40'])
    assert.throws(() => shared.setUsualSplit(ALEX, SAM, percent), { status: 400 });
  shared.setUsualSplit(ALEX, '2', 40);
  assert.equal(shared.getBalances(ALEX)[0].their_percent, 40);
  assert.equal(shared.getBalances(SAM)[0].their_percent, 60);
  assert.equal(owes(), 50, 'what was shared before stays');
  const res = share(['mine', 'theirs', 'joint'], 'usual');
  assert.deepEqual([res.changed, res.not_shared], [2, 1]);
  assert.equal(owes(), 50 + 40 - 60);
});

test('Undo of a bulk change puts each share back as it was', () => {
  const { shared, add, owes, services, category, stores } = setUp();
  const svc = services.transactionService;
  for (const id of ['a', 'b', 'c']) add(id, 100);
  shared.setShare('a', ALEX, { person_id: SAM, amount: 10 });
  const res = svc.changeTransactions({ ids: ['a', 'b', 'c'], share: { person_id: SAM, part: 'all' } }, ALEX);
  assert.equal(owes(), 300);
  services.splitService.saveSplits('c', [{ category_id: category('Dining Out'), amount: 100, owed_by: 'Friend' }]);
  assert.equal(owes(), 200);
  assert.deepEqual(svc.restoreTransactions({ transactions: res.before }, ALEX), { restored: 3 });
  assert.deepEqual([owes(), shared.getSharesOfTransactions(['a']).get('a')?.fixed_amount], [10, 10]);

  const stop = svc.changeTransactions({ ids: ['a', 'b'], share: null }, ALEX);
  assert.deepEqual([stop.changed, stop.not_shared, owes()], [1, 0, 0]);
  svc.restoreTransactions({ transactions: stop.before }, ALEX);
  assert.equal(owes(), 10);

  // The category comes first: a payment that is given a spending category can be shared in the same Save.
  stores.transactions.setTransactionCategory('b', category('Transfers'), 'user');
  assert.equal(svc.changeTransactions({ ids: ['b'], share: { person_id: SAM, part: 'all' } }, ALEX).not_shared, 1);
  const both = { ids: ['b'], category_id: category('Travel'), share: { person_id: SAM, part: 'all' } };
  assert.equal(svc.changeTransactions(both, ALEX).not_shared, 0);

  for (const share of ['usual', { person_id: SAM }, { person_id: 'x', part: 'all' }, { person_id: 9, part: 'all' }])
    assert.throws(() => svc.changeTransactions({ ids: ['a'], share }, ALEX), { status: 400 });
  const forged = { paid_by: SAM, owed_by: KIM, percent: 50, fixed_amount: null, amount: 1 };
  for (const share of [forged, 'x', { ...forged, owed_by: ALEX, percent: 500 }])
    assert.throws(() => svc.restoreTransactions({ transactions: [{ transaction_id: 'a', share }] }, ALEX), {
      status: 400,
    });
});

test('the budget counts a shared charge once, and someone who leaves takes what they owed along', () => {
  const { shared, add, owes, services, db } = setUp();
  add('dinner', 100);
  const lines = () => db.prepare('SELECT * FROM transaction_lines').all();
  const before = lines();
  shared.setShare('dinner', ALEX, { person_id: SAM, percent: 50 });
  services.sharedCostService.addPayment(ALEX, SAM, { from_id: SAM, amount: 10 }, TODAY);
  assert.deepEqual(lines(), before);
  assert.equal(owes(), 40);
  services.identityService.removeMember(SAM);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM shared_costs').get()?.n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM settle_ups').get()?.n, 0);
  assert.deepEqual(
    shared.getBalances(ALEX).map((b) => b.name),
    ['Kim'],
  );
});

test('settling up from an old screen: a payment is never saved the wrong way round', () => {
  const { shared, add, owes, db } = setUp();
  add('dinner', 100);
  add('hotel', 300, 'sam');
  shared.setShare('dinner', ALEX, { person_id: SAM, percent: 50 });
  // Alex's screen says Sam owes 50; by now Alex owes Sam 100.
  shared.setShare('hotel', SAM, { person_id: ALEX, percent: 50 });
  assert.throws(() => shared.addPayment(ALEX, SAM, { from_id: SAM, amount: 50 }, TODAY), { status: 409 });
  assert.equal(owes(), -100);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM settle_ups').get()?.n, 0);
});

test('the usual split belongs to two people: a third keeps theirs, and someone new starts at half', () => {
  const { shared, services, db } = setUp();
  const percents = (id: number) => shared.getBalances(id).map((b) => [b.name, b.their_percent]);
  shared.setUsualSplit(ALEX, KIM, 30);
  shared.setUsualSplit(SAM, ALEX, 60);
  shared.setUsualSplit(SAM, KIM, 20);
  assert.deepEqual(percents(ALEX), [
    ['Sam', 40],
    ['Kim', 30],
  ]);
  assert.deepEqual(percents(KIM), [
    ['Alex', 70],
    ['Sam', 80],
  ]);
  services.identityService.removeMember(SAM);
  db.exec("INSERT INTO people (id, name, role, passcode_hash) VALUES (2, 'Robin', 'member', 'h')");
  assert.equal(shared.getBalances(ALEX).find((b) => b.name === 'Robin')?.their_percent, 50);
});

test('Undo leaves a charge that two others share by now, and one that isn’t the payer’s', () => {
  const { shared, add, owes, services, db } = setUp();
  const svc = services.transactionService;
  add('dinner', 100);
  shared.setShare('dinner', SAM, { person_id: ALEX, percent: 50 });
  const { before } = svc.changeTransactions({ ids: ['dinner'], share: null }, SAM);
  shared.setShare('dinner', ALEX, { person_id: KIM, percent: 50 });
  assert.deepEqual(svc.restoreTransactions({ transactions: before }, SAM), { restored: 0 }); // and it says so
  assert.deepEqual([owes(ALEX, SAM), owes(ALEX, KIM)], [0, 50]);

  shared.setShare('dinner', ALEX, { person_id: null });
  const madeUp = { paid_by: SAM, owed_by: ALEX, percent: 100, fixed_amount: null, amount: 100 };
  svc.restoreTransactions({ transactions: [{ transaction_id: 'dinner', share: madeUp }] }, SAM);
  assert.equal(owes(), 0);
  // Its account is everyone's by now: nobody's in particular, so Undo still works.
  db.exec("UPDATE accounts SET person_id = NULL WHERE account_id = 'alex'");
  svc.restoreTransactions({ transactions: before }, SAM);
  assert.equal(owes(), 50);
});

test('a charge stays with who paid it when its account becomes someone else’s', () => {
  const { shared, add, owes, db } = setUp();
  add('dinner', 100);
  shared.setShare('dinner', ALEX, { person_id: SAM, percent: 50 });
  db.exec("UPDATE accounts SET person_id = 2 WHERE account_id = 'alex'");
  assert.equal(shared.setShare('dinner', ALEX, { person_id: SAM, percent: 100 }).share?.paid_by, ALEX);
  const { before } = shared.setShare('dinner', SAM, { person_id: ALEX, percent: 50 });
  assert.equal(before.share?.paid_by, ALEX);
  // Undo goes by who paid too, but once it isn't shared the account says who did.
  assert.equal(shared.restoreShare('dinner', ALEX, before.share), true);
  assert.equal(owes(), 100);
  shared.setShareOfOne('dinner', SAM, { person_id: ALEX, part: 'usual' });
  assert.equal(owes(), 50);
  shared.setShare('dinner', ALEX, { person_id: null });
  assert.equal(shared.restoreShare('dinner', ALEX, before.share), false);
});

test('money that paid a friend’s part back goes: what is shared grows, whichever way it went', async () => {
  // 120, of which a friend owed 30, paid 20 and never the rest: 100 is the household's, then all of it.
  const start = () => {
    const made = setUp();
    const { db, add, category, services, shared } = made;
    db.exec(`INSERT INTO items (item_id, access_token_enc, kind) VALUES ('other', 'x', 'bank'), ('own', '', 'manual');
      INSERT INTO accounts (account_id, item_id, name, type) VALUES
        ('otheraccount', 'other', 'Other', 'depository'), ('ownaccount', 'own', 'Own', 'depository'),
        ('simplefin', 'other', 'SimpleFIN', 'depository');
      INSERT INTO simplefin_accounts (account_id, conn_id, remote_id, missing_since) VALUES ('simplefin', 'c', 'r', '2026-12-01');`);
    return {
      ...made,
      owedWithPaymentOn: (account: string) => {
        add('dinner', 120);
        add('payment', -20, account);
        const dining = category('Dining Out');
        const parts = services.splitService.saveSplits('dinner', [
          { category_id: dining, amount: 90 },
          { category_id: dining, amount: 30, owed_by: 'Friend' },
        ]);
        services.paybackService.addPayback(parts[1].id, { transaction_id: 'payment', amount: 20 }, TODAY);
        services.paybackService.setOwedClosed(parts[1].id, true, TODAY);
        shared.setShare('dinner', ALEX, { person_id: SAM, percent: 50 });
        return made.owes();
      },
    };
  };
  const synced = start();
  assert.equal(synced.owedWithPaymentOn('alex'), 50);
  await syncBank(synced.db, [], ['payment']);
  assert.equal(synced.owes(), 60);

  const unlinked = start();
  assert.equal(unlinked.owedWithPaymentOn('otheraccount'), 50);
  unlinked.db.exec("UPDATE items SET access_token_enc = '' WHERE item_id = 'other'");
  await unlinked.services.linkService.removeConnection('other', OWNER_ID);
  assert.equal(unlinked.owes(), 60);

  const deleted = start();
  assert.equal(deleted.owedWithPaymentOn('ownaccount'), 50);
  assert.equal(deleted.services.manualAccountService.deleteManualAccount('ownaccount'), true);
  assert.equal(deleted.owes(), 60);

  const changed = start();
  assert.equal(changed.owedWithPaymentOn('simplefin'), 50);
  changed.services.simplefinAccountService.setAccountKind('simplefin', 'other', { removeTransactions: true });
  assert.equal(changed.owes(), 60);

  const missing = start();
  assert.equal(missing.owedWithPaymentOn('simplefin'), 50);
  missing.services.simplefinAccountService.removeMissingAccount('simplefin', TODAY);
  assert.equal(missing.owes(), 60);
});

test('a charge the bank takes back, and an imported copy of one shared already, aren’t owed for', async () => {
  const { shared, add, owes, db } = setUp();
  add('cancelled', 100);
  add('imported', 40, 'alex', { name: 'Market', day: '2026-12-11' });
  add('pending', 40, 'alex', { name: 'Market', pending: 1, day: '2026-12-11' });
  db.exec("UPDATE transactions SET import_source = 'csv' WHERE transaction_id = 'imported'");
  for (const id of ['cancelled', 'imported', 'pending']) shared.setShare(id, ALEX, { person_id: SAM, percent: 50 });
  assert.equal(owes(), 90);
  await syncBank(
    db,
    [{ transaction_id: 'posted', pending_transaction_id: 'pending', amount: 40, name: 'Market' }],
    ['cancelled', 'pending'],
  );
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transactions').get()?.n, 1);
  assert.equal(owes(), 20);
});

test('cash back that becomes spending is shared from then on', () => {
  const start = () => {
    const made = setUp();
    const { add, shared, services, category, db } = made;
    db.exec("INSERT INTO categories (name, kind, sort_order) VALUES ('Cash', 'transfer', 99)");
    add('costco', 100);
    shared.setShare('costco', ALEX, { person_id: SAM, percent: 50 });
    services.splitService.saveSplits('costco', [
      { category_id: category('Groceries'), amount: 60 },
      { category_id: category('Cash'), amount: 40 },
    ]);
    assert.equal(made.owes(), 30);
    return made;
  };
  const one = start();
  one.services.transactionService.changeTransactionCategory(
    'costco',
    { category_id: one.category('Groceries') },
    TODAY,
  );
  assert.equal(one.owes(), 50);
  const kind = start();
  kind.services.categoryService.updateCategory(kind.category('Cash'), { kind: 'expense' }, { budgetFrom: '2026-12' });
  assert.equal(kind.owes(), 50);
  const gone = start();
  gone.services.categoryService.deleteCategory(gone.category('Cash'));
  assert.equal(gone.owes(), 50);
});

test('cash back in a split isn’t shared, and a new name is kept for when the charge is gone', () => {
  const { shared, add, owes, services, category, stores } = setUp();
  add('costco', 100);
  shared.setShare('costco', ALEX, { person_id: SAM, percent: 50 });
  services.splitService.saveSplits('costco', [
    { category_id: category('Groceries'), amount: 60 },
    { category_id: category('Transfers'), amount: 40 },
  ]);
  assert.equal(owes(), 30);
  services.transactionService.changeTransactionDetails('costco', { display_name: 'Party food' });
  stores.links.deleteLink('bank');
  assert.equal(shared.getEntries(ALEX, SAM)[0].name, 'Party food');
});
