import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { wrapPlaidClient, PlaidError, plaidErrorCode, describePlaidError } from '../../src/clients/plaid.ts';
import { HttpError, GENERIC_MESSAGE } from '../../src/utils/http-errors.ts';
import { apiErrorHandler } from '../../src/api/middleware/errors.ts';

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
    statusCode: 0,
    body: undefined as unknown,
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
    apiErrorHandler(err, { path: '/api/x' }, res, () => {});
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
