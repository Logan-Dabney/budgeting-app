// The SimpleFIN client: where a pasted token may lead, what each answer means, and that the user
// name and password in the access address never end up in an error or an address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SimplefinError, createSimplefinClient } from '../../src/clients/simplefin/simplefin-client.ts';
import { HttpError } from '../../src/utils/http-errors.ts';

const ACCESS = 'https://user:s3cret@beta-bridge.simplefin.org/simplefin';
const token = (url: string) => Buffer.from(url).toString('base64');
const CLAIM = token('https://beta-bridge.simplefin.org/simplefin/claim/abc');

// A stand-in for fetch that answers every call the same way.
function clientFor(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { client: createSimplefinClient({ fetchImpl }), calls };
}

const answer = (extra: Record<string, unknown> = {}, account: Record<string, unknown> = {}) => ({
  errlist: [],
  connections: [{ conn_id: 'c1', name: 'First Bank' }],
  accounts: [
    {
      id: 'a1',
      conn_id: 'c1',
      name: 'Checking',
      currency: 'USD',
      balance: '100.50',
      'available-balance': '90',
      transactions: [
        { id: 't1', posted: 1793000000, amount: '-12.34', description: 'COFFEE', transacted_at: 1792990000 },
        { id: 't2', posted: 0, amount: '5', description: 'REFUND', payee: null, pending: true },
      ],
      ...account,
    },
  ],
  ...extra,
});

test('a setup token is swapped once, by POST, and only at SimpleFIN itself', async () => {
  const { client, calls } = clientFor(`${ACCESS}\n`);
  assert.equal(await client.claimAccessUrl(` ${CLAIM.slice(0, 10)}\n${CLAIM.slice(10)} `), ACCESS);
  assert.equal(calls[0].url, 'https://beta-bridge.simplefin.org/simplefin/claim/abc');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.redirect, 'error');

  for (const url of [
    'http://beta-bridge.simplefin.org/claim/x',
    'https://evil.example/claim/x',
    'https://beta-bridge.simplefin.org.evil.example/claim/x',
    'https://beta-bridge.simplefin.org@evil.example/claim/x',
    'https://beta-bridge.simplefin.org:8443/claim/x',
    'https://127.0.0.1/claim/x',
    'https://user:pw@beta-bridge.simplefin.org/claim/x',
    'file:///etc/passwd',
    'hello',
  ]) {
    await assert.rejects(client.claimAccessUrl(token(url)), (e: HttpError) => e.status === 400, url);
  }
  await assert.rejects(client.claimAccessUrl('not a token!'), (e: HttpError) => e.status === 400);
  assert.equal(calls.length, 1, 'none of those was sent anywhere');
});

test('an access address that leads elsewhere, or a used token, is refused', async () => {
  await assert.rejects(clientFor('https://user:s3cret@evil.example/x').client.claimAccessUrl(CLAIM), SimplefinError);
  await assert.rejects(clientFor('https://beta-bridge.simplefin.org/x').client.claimAccessUrl(CLAIM), SimplefinError);
  await assert.rejects(
    clientFor('https://us%er:s3cret@beta-bridge.simplefin.org/x').client.claimAccessUrl(CLAIM),
    SimplefinError,
  );
  await assert.rejects(clientFor(`${ACCESS}${'x'.repeat(5000)}`).client.claimAccessUrl(CLAIM), /can't read/);
  await assert.rejects(clientFor('Forbidden', 403).client.claimAccessUrl(CLAIM), /already used/);
});

test('accounts: the question asked and the answer read', async () => {
  const { client, calls } = clientFor(answer());
  const got = await client.getAccounts(ACCESS, { from: '2026-10-01', before: '2026-11-01', accountIds: ['a1', 'a&2'] });
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, '/simplefin/accounts');
  assert.equal(url.username + url.password, '');
  assert.equal(url.searchParams.get('start-date'), String(Date.UTC(2026, 9, 1) / 1000));
  assert.equal(url.searchParams.get('end-date'), String(Date.UTC(2026, 10, 1) / 1000));
  assert.deepEqual(url.searchParams.getAll('account'), ['a1', 'a&2']);
  assert.equal(
    (calls[0].init.headers as Record<string, string>).Authorization,
    `Basic ${Buffer.from('user:s3cret').toString('base64')}`,
  );
  assert.deepEqual(got.problems, []);
  assert.deepEqual(got.accounts, [
    {
      id: 'a1',
      connId: 'c1',
      bankName: 'First Bank',
      name: 'Checking',
      currency: 'USD',
      balance: 100.5,
      available: 90,
      transactions: [
        {
          id: 't1',
          postedAt: 1793000000,
          madeAt: 1792990000,
          amount: -12.34,
          description: 'COFFEE',
          payee: null,
          pending: false,
        },
        { id: 't2', postedAt: null, madeAt: null, amount: 5, description: 'REFUND', payee: null, pending: true },
      ],
    },
  ]);
});

test('accounts: what is wrong is kept with its bank or account; a list that is missing is not an empty one', async () => {
  const errlist = [
    { code: 'con.auth', msg: 'Sign in <b>again</b>', conn_id: 'c1' },
    { code: 'gen.', msg: 'You are close to your quota' },
  ];
  const { problems } = await clientFor(answer({ errlist })).client.getAccounts(ACCESS, { from: '2026-10-01' });
  assert.deepEqual(
    problems.map((p) => [p.connId, p.accountId, p.tooManyRequests]),
    [
      ['c1', null, false],
      [null, null, true],
    ],
  );
  const missing = await clientFor(answer({}, { transactions: undefined })).client.getAccounts(ACCESS, {
    from: '2026-10-01',
  });
  assert.equal(missing.accounts[0].transactions, null);
  const broken = await clientFor(answer({}, { transactions: [{ id: 'x', posted: 1, amount: 'lots' }] }))
    .client //
    .getAccounts(ACCESS, { from: '2026-10-01' });
  assert.equal(broken.accounts[0].transactions, null);
  assert.equal(broken.problems[0].accountId, 'a1');
});

test('a failed request says what to do and never shows the user name or password', async () => {
  for (const [status, words] of [
    [402, /payment/],
    [403, /new setup token/],
    [429, /too often/],
    [500, /500/],
  ] as const) {
    const failed = await clientFor(ACCESS, status)
      .client.getAccounts(ACCESS, { from: '2026-10-01' })
      .then(
        () => assert.fail('should fail'),
        (e: unknown) => e as SimplefinError,
      );
    assert.ok(failed instanceof SimplefinError);
    assert.match(failed.message, words);
    assert.equal(failed.tooManyRequests, status === 429);
    assert.ok(!`${failed.stack} ${JSON.stringify(failed)}`.includes('s3cret'));
  }
  const offline = createSimplefinClient({
    fetchImpl: (async () => {
      throw new Error(`connect failed ${ACCESS}`);
    }) as unknown as typeof fetch,
  });
  await assert.rejects(offline.getAccounts(ACCESS, { from: '2026-10-01' }), (e: SimplefinError) => {
    return e instanceof SimplefinError && !`${e.stack}${String(e.cause)}`.includes('s3cret');
  });
  await assert.rejects(clientFor('<html>').client.getAccounts(ACCESS, { from: '2026-10-01' }), /can't read/);
});

test('broken numbers and codes are caught where they come in', async () => {
  for (const balance of ['1e308', ' ', '0x10', 'NaN', 1e15]) {
    const got = await clientFor(answer({}, { balance })).client.getAccounts(ACCESS, { from: '2026-10-01' });
    assert.deepEqual([got.accounts, got.problems[0].accountId], [[], 'a1'], String(balance));
  }
  const errlist = [
    { code: { toString: 1 }, msg: 'Hm' },
    { code: 'con.', msg: 'Too many requests', conn_id: 'c1' },
  ];
  const { problems } = await clientFor(answer({ errlist })).client.getAccounts(ACCESS, { from: '2026-10-01' });
  assert.deepEqual(
    problems.map((p) => p.tooManyRequests),
    [false, false],
    "one bank's own limit doesn't stop the others",
  );
});
