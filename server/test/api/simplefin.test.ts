// The SimpleFIN routes: linking with a pasted token, saying what an account is, and neither in demo mode.
import { test } from 'node:test';
import type { SimplefinSetup } from '../../../shared/types/simplefin.ts';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/app.ts';
import { loadConfig } from '../../src/config/config.ts';
import { openDatabase } from '../../src/db/index.ts';
import { buildTestWiring } from '../wiring.ts';
import type { SimplefinAccount } from '../../src/clients/simplefin/types/simplefin-client.ts';
import { fakeSimplefin } from '../fakes.ts';

const PASSCODE = 'a-long-passcode';

// The parts of an account, a linked connection and an error these tests read.
type Answer = { type?: string; balance_current?: number; provider?: string; error?: string };

async function start(t: TestContext, env: Record<string, string> = {}, account: Partial<SimplefinAccount> = {}) {
  const config = loadConfig({
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    APP_PASSCODE: PASSCODE,
    PLAID_CLIENT_ID: 'id',
    PLAID_SECRET: 'secret',
    ...env,
  });
  const simplefin = fakeSimplefin({
    answer: () => ({
      problems: [],
      accounts: [
        {
          id: 'a',
          connId: 'c',
          bankName: 'First Bank',
          name: 'Everyday',
          currency: 'USD',
          balance: -20,
          available: null,
          transactions: [],
          ...account,
        },
      ],
    }),
  });
  const wiring = buildTestWiring(openDatabase(':memory:'), { simplefin, config });
  const server = createApp({ ...wiring, getConfig: () => config }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const send = async (method: string, path: string, body?: unknown, auth = `Bearer ${PASSCODE}`) => {
    const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Answer };
  };
  return { send, simplefin, stores: wiring.stores, services: wiring.services };
}

test('a pasted token links the banks, and an account can be told what it is', async (t) => {
  const { send, stores } = await start(t);
  assert.equal((await send('POST', '/link/simplefin', {})).status, 400);
  assert.equal((await send('POST', '/link/simplefin', { setup_token: 5 })).status, 400);
  const linked = await send('POST', '/link/simplefin', { setup_token: 'token' });
  assert.deepEqual(linked, { status: 200, body: { item_id: 'simplefin', sync: { added: 0, removed: 0 } } });

  const [{ account_id: id }] = stores.simplefinAccounts.getSimplefinAccounts();
  const changed = await send('PUT', `/accounts/${id}/kind`, { kind: 'card' });
  assert.deepEqual([changed.status, changed.body.type, changed.body.balance_current], [200, 'credit', 20]);
  assert.equal((await send('PUT', `/accounts/${id}/kind`, { kind: 'boat' })).status, 400);
  assert.equal((await send('PUT', '/accounts/nope/kind', { kind: 'card' })).status, 404);

  const setup = (await send('GET', '/simplefin')).body as SimplefinSetup;
  assert.deepEqual(setup.held_accounts, []);
  assert.deepEqual(
    setup.kinds.find((k) => k.id === 'mortgage'),
    {
      id: 'mortgage',
      label: 'Mortgage',
      type: 'loan',
      subtype: 'mortgage',
    },
  );
  assert.equal((await send('POST', '/simplefin/held/nope', {})).status, 400);
  assert.equal((await send('POST', '/simplefin/held/nope', { account_id: null })).status, 404);
  assert.equal((await send('DELETE', `/simplefin/accounts/${id}`)).status, 409);
  assert.equal((await send('DELETE', '/simplefin/accounts/nope')).status, 404);

  const items = await send('GET', '/items');
  assert.ok(!JSON.stringify(items.body).includes('user:pass'));
  assert.equal((items.body as Answer[])[0].provider, 'simplefin');
});

test('demo mode never links through SimpleFIN', async (t) => {
  const { send, simplefin, stores } = await start(t, { DEMO_MODE: 'true' });
  assert.equal((await send('POST', '/link/simplefin', { setup_token: 'token' })).status, 403);
  assert.deepEqual([simplefin.queries, stores.links.getLinkById('simplefin')], [[], undefined]);
});

test("a member can't remove an account's transactions by changing its kind", async (t) => {
  const postedAt = Date.now() / 1000 - 5 * 24 * 60 * 60;
  const { send, stores, services } = await start(
    t,
    {},
    {
      name: 'Everyday Checking',
      transactions: [
        { id: 't1', postedAt, madeAt: null, amount: -12, description: 'COFFEE', payee: null, pending: false },
      ],
    },
  );
  await send('POST', '/link/simplefin', { setup_token: 'token' });
  const [{ account_id: id }] = stores.simplefinAccounts.getSimplefinAccounts();
  const count = async () => ((await send('GET', '/transactions')).body as unknown as unknown[]).length;
  assert.equal(await count(), 1);

  const sam = stores.people.insertMember({ name: 'Sam', passcode_hash: 'not used here' });
  const auth = `Session ${services.passkeyService.createPasscodeSession(sam.id).token}`;
  for (const [remove, status] of [
    [true, 403],
    ['true', 409],
    [1, 409],
    [undefined, 409],
  ]) {
    const res = await send('PUT', `/accounts/${id}/kind`, { kind: 'loan', remove_transactions: remove }, auth);
    assert.equal(res.status, status, String(remove));
    assert.equal(await count(), 1);
  }
  assert.equal((await send('PUT', `/accounts/${id}/kind`, { kind: 'loan', remove_transactions: true })).status, 200);
  assert.equal(await count(), 0);
});
