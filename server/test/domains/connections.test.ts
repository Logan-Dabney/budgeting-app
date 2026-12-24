// GET /api/items says which banks are Plaid's made-up test ones, from their stored access token, and
// which need signing in to again; signing in again keeps the connection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { PlaidError } from '../../src/clients/plaid/plaid-client.ts';
import { encrypt } from '../../src/utils/crypto.ts';
import { fakePlaid } from '../fakes.ts';
import { buildTestWiring } from '../wiring.ts';

test('Sandbox banks are marked, whatever environment the app is on now; the token is never in the answer', () => {
  const db = openDatabase(':memory:');
  const key = Buffer.alloc(32, 7);
  const { services, stores } = buildTestWiring(db, { config: { encryptionKey: key } });
  const add = (item_id: string, access_token_enc: string) =>
    stores.links.upsertLink({
      item_id,
      access_token_enc,
      institution_id: null,
      institution_name: item_id,
      kind: 'bank',
    });
  add('test', encrypt('access-sandbox-1', key));
  add('real', encrypt('access-production-1', key));
  add('unreadable', encrypt('access-sandbox-2', Buffer.alloc(32, 1)));
  add('demo', '');
  stores.links.insertManualLinkIfMissing('manual');
  const links = services.linkService.getConnections();
  assert.deepEqual(Object.fromEntries(links.map((l) => [l.item_id, l.sandbox])), {
    test: true,
    real: false,
    unreadable: false,
    demo: false,
  });
  assert.ok(!JSON.stringify(links).includes('access'));
});

// A bank that sends one new charge each sync, until `state.expired` is set.
function startWithExpiredBank() {
  const db = openDatabase(':memory:');
  const state = {
    expired: false,
    trouble: null as Error | null,
    hold: null as Promise<void> | null,
    cursors: [] as (string | undefined)[],
    tokens: [] as unknown[],
  };
  const charge = (id: string) => ({ transaction_id: id, account_id: 'acc', date: '2026-12-01', name: id, amount: 5 });
  const plaid = fakePlaid({
    link: {
      createRepairToken: async (options) => {
        state.tokens.push(options);
        return { link_token: 'repair-1', expiration: 'x' };
      },
    },
    sync: {
      transactions: async (_token, { cursor }) => {
        const { expired, trouble } = state;
        await state.hold;
        if (trouble) throw trouble;
        if (expired) throw new PlaidError('ITEM_LOGIN_REQUIRED', 'ITEM_LOGIN_REQUIRED: sign in again');
        state.cursors.push(cursor);
        const n = state.cursors.length;
        return { added: [charge(`t${n}`)], modified: [], removed: [], has_more: false, next_cursor: `c${n}` } as never;
      },
      balances: async () => [{ account_id: 'acc', name: 'Checking', type: 'depository' }] as never,
      liabilities: async () => ({ accounts: [], liabilities: {} }) as never,
    },
  });
  const config = { encryptionKey: Buffer.alloc(32, 7), plaidRedirectUri: 'https://budget.example/' };
  const { services, stores } = buildTestWiring(db, { plaid, config });
  stores.links.upsertLink({
    item_id: 'bank1',
    access_token_enc: encrypt('access-production-1', config.encryptionKey),
    institution_id: 'ins_1',
    institution_name: 'Chase',
    kind: 'bank',
  });
  const sync = async () => {
    await services.syncService.syncAllConnections('auto');
    return services.alertService.checkAlerts('2026-12-20').filter((a) => a.kind === 'signin');
  };
  return { db, state, services, stores, sync };
}
const needsSignIn = (services: ReturnType<typeof startWithExpiredBank>['services']) =>
  services.linkService.getConnections().map((c) => c.needs_sign_in);

test('an expired sign-in raises one alert each time it happens, that leads to the bank', async () => {
  const { db, state, services, stores, sync } = startWithExpiredBank();
  assert.deepEqual(await sync(), []);
  assert.deepEqual(needsSignIn(services), [false]);
  db.exec("UPDATE items SET last_synced_at = '2026-12-01 10:00:00'");

  state.expired = true;
  const [alert] = await sync();
  assert.equal(alert.title, 'Chase needs you to sign in again');
  assert.equal(alert.url, '#/settings/accounts?bank=bank1');
  assert.deepEqual(needsSignIn(services), [true]);
  assert.deepEqual(await sync(), [], 'not again while it lasts');
  assert.ok(services.alertService.getAlertInbox('member', 50).alerts.some((a) => a.kind === 'signin'));

  state.expired = false;
  assert.deepEqual(await sync(), []);
  state.expired = true;
  assert.equal((await sync()).length, 1, 'it expired a second time');

  for (const trouble of [new Error('getaddrinfo ENOTFOUND'), new PlaidError('INSTITUTION_DOWN', 'try later')]) {
    state.trouble = trouble;
    assert.deepEqual(await sync(), []);
    assert.deepEqual(needsSignIn(services), [true], 'it is still expired');
  }
  // Signed in, but the bank is down: that is what's wrong now.
  await services.linkService.syncRepairedConnection('bank1');
  assert.deepEqual(needsSignIn(services), [false]);
  assert.equal(stores.links.getLinkById('bank1')!.last_error, 'try later');

  state.trouble = null;
  await sync();
  state.trouble = new PlaidError('ITEM_NOT_FOUND', 'gone');
  await sync();
  assert.deepEqual(needsSignIn(services), [false], 'signing in would not fix this');
});

test('a sync that started before the sign-in does not ask for it again, also when the bank is down after it', async () => {
  const { state, services, stores, sync } = startWithExpiredBank();
  state.expired = true;
  let release = () => {};
  state.hold = new Promise((resolve) => (release = resolve));
  const running = services.syncService.syncAllConnections('auto'); // asked Plaid before the sign-in
  state.trouble = new PlaidError('INSTITUTION_DOWN', 'try later');
  const repaired = services.linkService.syncRepairedConnection('bank1');
  release();
  await running;
  assert.deepEqual(await repaired, { item_id: 'bank1', sync: { error: 'try later' } });
  assert.deepEqual(needsSignIn(services), [false]);
  assert.equal(stores.links.getLinkById('bank1')!.last_error, 'try later');
  assert.deepEqual(await sync(), []);
});

test('signing in again while a sync is running syncs once more after it', async () => {
  const { state, services, stores, sync } = startWithExpiredBank();
  state.expired = true;
  let release = () => {};
  state.hold = new Promise((resolve) => (release = resolve));
  const running = sync(); // asked Plaid before the sign-in
  state.expired = false;
  const repaired = services.linkService.syncRepairedConnection('bank1');
  release();
  await running;
  assert.equal((await repaired).sync.added, 1);
  assert.equal(stores.links.getLinkById('bank1')!.last_error, null);
});

test('signing in again keeps the connection and its transactions, and carries on where it stopped', async () => {
  const { db, state, services, stores, sync } = startWithExpiredBank();
  await sync();
  state.expired = true;
  await sync();
  const before = stores.links.getLinkById('bank1')!;

  assert.deepEqual(await services.linkService.createRepairToken('bank1'), { link_token: 'repair-1', expiration: 'x' });
  assert.deepEqual(state.tokens, [{ access_token: 'access-production-1', redirect_uri: 'https://budget.example/' }]);
  state.expired = false;
  const repaired = await services.linkService.syncRepairedConnection('bank1');
  assert.deepEqual([repaired.item_id, repaired.sync.added], ['bank1', 1]);

  const after = stores.links.getLinkById('bank1')!;
  assert.equal(after.access_token_enc, before.access_token_enc);
  assert.equal(after.last_error, null);
  assert.deepEqual(state.cursors, [undefined, 'c1'], 'from the saved cursor, not from the start');
  const ids = db.prepare('SELECT transaction_id FROM transactions ORDER BY transaction_id').all();
  assert.deepEqual(
    ids.map((r) => r.transaction_id),
    ['t1', 't2'],
  );
});

test('only a bank linked through Plaid, with a readable token, can be signed in to again', async () => {
  const { services, stores } = startWithExpiredBank();
  stores.links.insertManualLinkIfMissing('manual');
  const link = { access_token_enc: 'x', institution_id: null, institution_name: 'Other', kind: 'bank' as const };
  stores.links.upsertLink({ ...link, item_id: 'simplefin', provider: 'simplefin' });
  stores.links.upsertLink({ ...link, item_id: 'unreadable' });
  stores.links.setLinkError('simplefin', 'ITEM_LOGIN_REQUIRED: not one of ours');
  assert.deepEqual(needsSignIn(services), [false, false, false]);
  for (const id of ['nope', 'manual', 'simplefin']) {
    await assert.rejects(services.linkService.createRepairToken(id), { status: 404 });
    await assert.rejects(services.linkService.syncRepairedConnection(id), { status: 404 });
  }
  await assert.rejects(services.linkService.createRepairToken('unreadable'), {
    status: 400,
    message: /ENCRYPTION_KEY/,
  });
});
