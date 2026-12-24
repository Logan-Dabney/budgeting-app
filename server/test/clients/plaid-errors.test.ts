import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import {
  wrapPlaidClient,
  plaidClient,
  offlinePlaidClient,
  PlaidError,
  plaidErrorCode,
  describePlaidError,
} from '../../src/clients/plaid/plaid-client.ts';
import { LogService } from '../../src/domains/logging/log-service.ts';
import { HttpError, GENERIC_MESSAGE } from '../../src/utils/http-errors.ts';
import { createErrorHandler } from '../../src/api/middleware/errors.ts';

const SECRET = 'plaid-secret-do-not-log';
// Shaped like the axios error Plaid's SDK throws: it carries the request headers.
const axiosError = (data: object) =>
  Object.assign(new Error('Request failed with status code 400'), {
    config: { headers: { 'PLAID-SECRET': SECRET } },
    response: { status: 400, data },
  });

function respond(err: unknown) {
  const logged: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void logged.push(args.map((a) => inspect(a)).join(' '));
  const res = {
    headersSent: false,
    destroy: () => assert.fail('nothing was sent yet'),
    statusCode: 0,
    body: undefined as unknown,
    set: () => assert.fail('no header to set'),
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  };
  try {
    // The real log, so this shows what it prints.
    const logService = new LogService({ directory: null, getSecrets: () => [] });
    createErrorHandler(logService)(err, { method: 'GET', path: '/api/x' }, res, () => {});
  } finally {
    console.error = original;
  }
  return { res, logged: logged.join('\n') };
}

test('a failed Plaid call throws a PlaidError without the request headers', async () => {
  const api = wrapPlaidClient({
    async itemGet() {
      throw axiosError({ error_code: 'ITEM_LOGIN_REQUIRED', error_message: 'login again' });
    },
    async accountsGet() {
      return { data: { accounts: [] } };
    },
  });
  assert.deepEqual(await api.accountsGet(), { data: { accounts: [] } });
  const err = await api.itemGet().catch((e: unknown) => e);
  assert.ok(err instanceof PlaidError && err instanceof HttpError);
  assert.equal(err.status, 502);
  assert.equal(err.code, 'ITEM_LOGIN_REQUIRED');
  assert.equal(err.message, 'ITEM_LOGIN_REQUIRED: login again');
  assert.equal(plaidErrorCode(err), 'ITEM_LOGIN_REQUIRED');
  assert.equal(describePlaidError(err), 'ITEM_LOGIN_REQUIRED: login again');
  assert.ok(!inspect(err, { depth: 10 }).includes(SECRET));

  // The app gets Plaid's message as a 502; the log gets the message only.
  const { res, logged } = respond(err);
  assert.equal(res.statusCode, 502);
  assert.deepEqual(res.body, { error: 'ITEM_LOGIN_REQUIRED: login again' });
  assert.match(logged, /ITEM_LOGIN_REQUIRED/);
  assert.ok(!logged.includes(SECRET));
});

test('errors that never reached Plaid pass through unchanged', async () => {
  const offline = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
  const api = wrapPlaidClient({
    async itemGet() {
      throw offline;
    },
  });
  assert.equal(await api.itemGet().catch((e: unknown) => e), offline);
  assert.equal(plaidErrorCode(offline), undefined, "a network error's code isn't a Plaid code");
});

test('an unexpected error is a generic 500 and its secrets stay out of the log', () => {
  const { res, logged } = respond(axiosError({ error_code: 'X', error_message: 'y' }));
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { error: GENERIC_MESSAGE });
  assert.match(logged, /Request failed/);
  assert.ok(!logged.includes(SECRET));
});

test('the narrow client turns each call into the Plaid request it stands for', async () => {
  const requests: [string, unknown][] = [];
  const sdk = Object.fromEntries(
    [
      'linkTokenCreate',
      'itemPublicTokenExchange',
      'itemRemove',
      'transactionsSync',
      'accountsGet',
      'liabilitiesGet',
      'investmentsHoldingsGet',
      'investmentsTransactionsGet',
      'itemGet',
      'sandboxPublicTokenCreate',
    ].map((name) => [
      name,
      async (req: unknown) => {
        requests.push([name, req]);
        return {
          data: {
            link_token: 'l',
            expiration: 'e',
            item_id: 'i',
            access_token: 'a',
            accounts: ['acc'],
            item: { item_id: 'i2' },
            public_token: 'pub',
          },
        };
      },
    ]),
  );
  const plaid = plaidClient(sdk);
  assert.deepEqual(
    await plaid.link.createLinkToken({
      products: ['transactions'],
      optional_products: ['liabilities'],
      days_requested: 730,
    }),
    { link_token: 'l', expiration: 'e' },
  );
  await plaid.link.createLinkToken({ products: ['investments'], redirect_uri: 'https://x/cb' });
  await plaid.link.createRepairToken({ access_token: 'a', redirect_uri: 'https://x/cb' });
  assert.deepEqual(await plaid.link.exchangePublicToken('p'), { item_id: 'i', access_token: 'a' });
  await plaid.link.removeItem('a');
  await plaid.sync.transactions('a', { cursor: 'c', count: 500 });
  assert.deepEqual(await plaid.sync.balances('a'), ['acc']);
  await plaid.sync.liabilities('a');
  await plaid.sync.holdings('a');
  await plaid.sync.investmentTransactions('a', { start: '2026-01-01', end: '2026-02-01', count: 500, offset: 3 });
  assert.equal(await plaid.scripts.itemIdFor('a'), 'i2');
  assert.equal(await plaid.scripts.sandboxPublicToken('ins_1', ['transactions'], { override_username: 'u' }), 'pub');
  await plaid.scripts.sandboxPublicToken('ins_2', ['investments']);
  const base = { user: { client_user_id: 'owner' }, client_name: 'Budget', language: 'en', country_codes: ['US'] };
  assert.deepEqual(requests, [
    [
      'linkTokenCreate',
      {
        ...base,
        products: ['transactions'],
        optional_products: ['liabilities'],
        transactions: { days_requested: 730 },
      },
    ],
    ['linkTokenCreate', { ...base, products: ['investments'], redirect_uri: 'https://x/cb' }],
    ['linkTokenCreate', { ...base, access_token: 'a', redirect_uri: 'https://x/cb' }],
    ['itemPublicTokenExchange', { public_token: 'p' }],
    ['itemRemove', { access_token: 'a' }],
    ['transactionsSync', { access_token: 'a', cursor: 'c', count: 500 }],
    ['accountsGet', { access_token: 'a' }],
    ['liabilitiesGet', { access_token: 'a' }],
    ['investmentsHoldingsGet', { access_token: 'a' }],
    [
      'investmentsTransactionsGet',
      { access_token: 'a', start_date: '2026-01-01', end_date: '2026-02-01', options: { count: 500, offset: 3 } },
    ],
    ['itemGet', { access_token: 'a' }],
    [
      'sandboxPublicTokenCreate',
      { institution_id: 'ins_1', initial_products: ['transactions'], options: { override_username: 'u' } },
    ],
    ['sandboxPublicTokenCreate', { institution_id: 'ins_2', initial_products: ['investments'] }],
  ]);
});

test('the narrow client rethrows Plaid failures as PlaidError, and the offline one always fails', async () => {
  // Every SDK method the client uses fails; every call through the client must
  // come back as a PlaidError without the secret, whichever part it is in.
  const methods = [
    'linkTokenCreate',
    'itemPublicTokenExchange',
    'itemRemove',
    'transactionsSync',
    'accountsGet',
    'liabilitiesGet',
    'investmentsHoldingsGet',
    'investmentsTransactionsGet',
    'itemGet',
    'sandboxPublicTokenCreate',
  ];
  const sdk = Object.fromEntries(
    methods.map((name) => [
      name,
      async () => {
        throw axiosError({ error_code: 'ITEM_LOGIN_REQUIRED', error_message: 'login again' });
      },
    ]),
  );
  const plaid = plaidClient(sdk);
  const calls: [string, () => Promise<unknown>][] = [
    ['link.createLinkToken', () => plaid.link.createLinkToken({ products: [] })],
    ['link.exchangePublicToken', () => plaid.link.exchangePublicToken('p')],
    ['link.createRepairToken', () => plaid.link.createRepairToken({ access_token: 'a' })],
    ['link.removeItem', () => plaid.link.removeItem('a')],
    ['sync.transactions', () => plaid.sync.transactions('a', { count: 1 })],
    ['sync.balances', () => plaid.sync.balances('a')],
    ['sync.liabilities', () => plaid.sync.liabilities('a')],
    ['sync.holdings', () => plaid.sync.holdings('a')],
    [
      'sync.investmentTransactions',
      () => plaid.sync.investmentTransactions('a', { start: '2026-01-01', end: '2026-02-01', count: 1, offset: 0 }),
    ],
    ['scripts.itemIdFor', () => plaid.scripts.itemIdFor('a')],
    ['scripts.sandboxPublicToken', () => plaid.scripts.sandboxPublicToken('ins_1', ['transactions'])],
  ];
  for (const [name, call] of calls) {
    const err = await call().catch((e: unknown) => e);
    assert.ok(err instanceof PlaidError, name);
    assert.equal(err.code, 'ITEM_LOGIN_REQUIRED', name);
    assert.ok(!inspect(err, { depth: 10 }).includes(SECRET), name);
  }

  const offline = offlinePlaidClient('Plaid is off');
  const off = await offline.link.createLinkToken({ products: [] }).catch((e: unknown) => e);
  assert.ok(off instanceof PlaidError);
  assert.equal(off.status, 502);
  assert.equal(off.message, 'Plaid is off');
});
