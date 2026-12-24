// More than one person (issue #120): names and passcodes, a lockout for each, and what only the
// owner may do.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/app.ts';
import { openDatabase } from '../../src/db/index.ts';
import { fakePush } from '../fakes.ts';
import { buildTestWiring } from '../wiring.ts';

const OWNER_PASSCODE = 'the-owner-passcode';
const SAM_PASSCODE = 'sams-own-passcode';
const ONLY_OWNER = 'Only the person who runs this app can do that.';

// The answers differ by route, and each test checks the fields it reads.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = { status: number; retryAfter: string | null; body: any };

async function start(t: TestContext, extraConfig: { demo?: boolean } = {}) {
  let clock = Date.UTC(2026, 11, 22, 18);
  const now = () => new Date(clock);
  const db = openDatabase(':memory:');
  const config = {
    appPasscode: OWNER_PASSCODE,
    encryptionKey: Buffer.alloc(32, 7),
    plaidEnv: 'sandbox' as const,
    ...extraConfig,
  };
  const push = fakePush();
  const wiring = buildTestWiring(db, { config, now, push });
  const app = createApp({ ...wiring, getConfig: () => config });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, path: string, auth = '', body?: unknown): Promise<Answer> => {
    const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      headers: { Authorization: auth, 'Content-Type': 'application/json', Origin: 'http://localhost' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {
      status: res.status,
      retryAfter: res.headers.get('retry-after'),
      body: await res.json().catch(() => null),
    };
  };
  const login = (name: string | undefined, passcode: string) => call('POST', '/login', '', { name, passcode });
  const signIn = async (name: string | undefined, passcode: string) => {
    const { status, body } = await login(name, passcode);
    assert.equal(status, 200, JSON.stringify(body));
    return `Session ${body.token}`;
  };
  const owner = await signIn(undefined, OWNER_PASSCODE);
  const add = (more: object = {}) =>
    call('POST', '/people', owner, {
      name: 'Sam',
      starting_passcode: SAM_PASSCODE,
      owner_name: 'Alex',
      passcode: OWNER_PASSCODE,
      ...more,
    });
  return {
    ...wiring,
    app,
    db,
    push,
    call,
    login,
    signIn,
    owner,
    add,
    addSam: async () => {
      const { status, body } = await add();
      assert.equal(status, 201, JSON.stringify(body));
      return { id: body.id as number, auth: await signIn('Sam', SAM_PASSCODE) };
    },
    sessionOf: (personId: number) => `Session ${wiring.services.passkeyService.createPasscodeSession(personId).token}`,
    advance: (ms: number) => void (clock += ms),
  };
}

test('adding someone: they sign in with their name and passcode, and see the same money', async (t) => {
  const { call, owner, signIn, addSam, login, db, logService } = await start(t);
  assert.equal((await call('GET', '/passkey/status')).body.askName, false);
  assert.deepEqual((await call('GET', '/info', owner)).body.person, { id: 1, name: 'Owner', role: 'owner' });

  const sam = await addSam();
  assert.equal((await call('GET', '/passkey/status')).body.askName, true);
  assert.deepEqual((await call('GET', '/info', sam.auth)).body.person, { id: sam.id, name: 'Sam', role: 'member' });
  assert.deepEqual((await call('GET', '/info', owner)).body.person, { id: 1, name: 'Alex', role: 'owner' });
  assert.deepEqual((await call('GET', '/info', sam.auth)).body.people, [
    { id: 1, name: 'Alex' },
    { id: sam.id, name: 'Sam' },
  ]);
  assert.equal((await call('GET', '/accounts', sam.auth)).status, 200);

  const { body: people } = await call('GET', '/people', owner);
  assert.deepEqual(
    people.map((p: object) => Object.keys(p).sort()),
    [
      ['created_at', 'id', 'name', 'role'],
      ['created_at', 'id', 'name', 'role'],
    ],
  );
  assert.deepEqual(
    people.map((p: { name: string }) => p.name),
    ['Alex', 'Sam'],
  );

  // Names ignore case and spaces at the ends. The owner has a name too, and needs none.
  await signIn(' sam ', SAM_PASSCODE);
  await signIn('ALEX', OWNER_PASSCODE);
  await signIn(undefined, OWNER_PASSCODE);
  // Each passcode opens only its own sign-in.
  assert.equal((await login(undefined, SAM_PASSCODE)).status, 401);
  assert.equal((await login('Sam', OWNER_PASSCODE)).status, 401);
  assert.equal((await call('GET', '/accounts', `Passcode ${SAM_PASSCODE}`)).status, 401);
  const nobody = await login('Kim', SAM_PASSCODE);
  assert.deepEqual([nobody.status, nobody.body], [401, { error: 'Unauthorized', passcode: true }]);
  assert.equal((await login('', OWNER_PASSCODE)).status, 400);

  const { passcode_hash: hash } = db.prepare("SELECT passcode_hash FROM people WHERE name = 'Sam'").get() as {
    passcode_hash: string;
  };
  assert.match(hash, /^scrypt1\.[\w-]{22}\.[\w-]{43}$/);
  assert.ok(!logService.lines.some((l) => /Sam|Alex|passcode-/i.test(l.message)), 'the log never says who');
});

test('adding someone: what is refused, and nobody is added', async (t) => {
  const { add, call, owner } = await start(t);
  const refused = async (more: object, status: number, message: RegExp) => {
    const res = await add(more);
    assert.equal(res.status, status);
    assert.match(res.body.error, message);
  };
  await refused({ name: ' ' }, 400, /Enter their name/);
  await refused({ name: 5 }, 400, /Enter their name/);
  await refused({ name: 'x'.repeat(41) }, 400, /at most 40/);
  await refused({ starting_passcode: 'too-short' }, 400, /at least 12/);
  await refused({ owner_name: undefined }, 400, /Enter your own name/);
  await refused({ name: 'ALEX' }, 400, /different from yours/);
  await refused({ passcode: undefined }, 400, /Enter your passcode/);
  await refused({ passcode: 'not-the-passcode' }, 401, /Unauthorized/);
  await refused({ starting_passcode: OWNER_PASSCODE }, 400, /different from yours/);
  assert.equal((await call('GET', '/people', owner)).body.length, 1);
  assert.equal((await call('GET', '/people', owner)).body[0].name, 'Owner', 'nor is the owner renamed');

  // Two at once: the name is checked again when it's saved.
  const both = await Promise.all([add(), add()]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 400]);
  await refused({ name: 'sam' }, 400, /already has that name/);
  assert.equal((await add({ name: 'Kim', owner_name: undefined })).status, 201, 'the owner has given a name by now');
});

test('names ignore case in every alphabet', async (t) => {
  const { add, signIn } = await start(t);
  assert.equal((await add({ name: 'Élodie', owner_name: 'Zoé' })).status, 201);
  await signIn('élodie', SAM_PASSCODE);
  await signIn('E\u0301LODIE', SAM_PASSCODE); // the accent as a character of its own
  await signIn('ZOÉ', OWNER_PASSCODE);
  assert.equal((await add({ name: 'ÉLODIE', owner_name: undefined })).status, 400);
  assert.equal((await add({ name: 'zoÉ', owner_name: undefined })).status, 400);
});

test('demo mode adds nobody: its passcode is public', async (t) => {
  const { add } = await start(t, { demo: true });
  assert.equal((await add()).status, 403);
});

test("the lockout counts for each person: a member can't clear the owner's by signing in", async (t) => {
  const { login, addSam, call, signIn, advance } = await start(t);
  const sam = await addSam();
  for (let i = 0; i < 4; i++) assert.equal((await login(undefined, `guess-${i}`)).status, 401);
  await signIn('Sam', SAM_PASSCODE);
  assert.equal((await login('Alex', 'guess-4')).status, 401); // the fifth, by name this time
  const locked = await login(undefined, OWNER_PASSCODE);
  assert.equal(locked.status, 429);
  assert.equal(locked.retryAfter, '60');
  assert.equal((await call('GET', '/accounts', `Passcode ${OWNER_PASSCODE}`)).status, 429);
  await signIn('Sam', SAM_PASSCODE);
  assert.equal((await call('GET', '/accounts', sam.auth)).status, 200);
  advance(61_000);
  await signIn(undefined, OWNER_PASSCODE);

  // Names that are nobody's share a count, which locks nobody.
  for (let i = 0; i < 5; i++) assert.equal((await login(`nobody-${i}`, 'x')).status, 401);
  assert.equal((await login('someone else', 'x')).status, 429);
  await signIn('Sam', SAM_PASSCODE);
});

test("a member's wrong passcodes count together wherever they are typed", async (t) => {
  const { login, addSam, call } = await start(t);
  const { auth } = await addSam();
  const signInWrong = () => login('Sam', 'wrong-passcode');
  const faceIdWrong = () => call('POST', '/passkey/register/options', auth, { passcode: 'wrong-passcode' });
  const changeWrong = () =>
    call('PUT', '/passcode', auth, { passcode: 'wrong-passcode', new_passcode: 'a-brand-new-passcode' });
  for (const wrong of [signInWrong, faceIdWrong, changeWrong, faceIdWrong, changeWrong])
    assert.equal((await wrong()).status, 401);
  for (const wrong of [signInWrong, faceIdWrong, changeWrong]) assert.equal((await wrong()).status, 429);
});

test("guesses at a member's passcode sent all at once are still counted one by one", async (t) => {
  const { login, addSam, signIn, advance } = await start(t);
  await addSam();
  const guesses = [...Array.from({ length: 8 }, (_, i) => `guess-${i}`), SAM_PASSCODE];
  const statuses = (await Promise.all(guesses.map((g) => login('Sam', g)))).map((r) => r.status);
  assert.equal(statuses.filter((s) => s === 401).length, 5);
  assert.equal(statuses.filter((s) => s === 429).length, 4);
  advance(61_000);
  await signIn('Sam', SAM_PASSCODE);
});

test('typing the passcode again means your own', async (t) => {
  const { call, owner, addSam } = await start(t);
  const sam = await addSam();
  const setUp = (auth: string, passcode: string) => call('POST', '/passkey/register/options', auth, { passcode });
  assert.equal((await setUp(sam.auth, OWNER_PASSCODE)).status, 401);
  assert.equal((await setUp(sam.auth, SAM_PASSCODE)).status, 200);
  assert.equal((await setUp(owner, SAM_PASSCODE)).status, 401);
  assert.equal((await setUp(owner, OWNER_PASSCODE)).status, 200);
  const saveKeys = (passcode: string) =>
    call('PUT', '/config', owner, { values: { ANTHROPIC_API_KEY: 'sk-ant-something-long' }, passcode });
  const wrong = await saveKeys(SAM_PASSCODE);
  assert.deepEqual([wrong.status, wrong.body.passcode], [401, true]);
});

test('a member changes their passcode: their other devices are signed out, nobody else is', async (t) => {
  const { call, owner, addSam, signIn, login, db } = await start(t);
  const { id, auth } = await addSam();
  const other = await signIn('Sam', SAM_PASSCODE);
  // One opened with Face ID, which no passcode mark ends by itself.
  db.prepare(
    `INSERT INTO passkeys (id, person_id, public_key, counter, name) VALUES ('key', ?, 'pk', 0, 'iPhone')`,
  ).run(id);
  db.prepare(
    "UPDATE sessions SET passkey_id = 'key', passcode_mark = NULL WHERE rowid = (SELECT MAX(rowid) FROM sessions)",
  ).run();
  assert.equal((await call('GET', '/accounts', other)).status, 200);

  const change = (passcode: unknown, next: unknown, as = auth) =>
    call('PUT', '/passcode', as, { passcode, new_passcode: next });
  assert.equal((await change('wrong-passcode', 'a-brand-new-passcode')).status, 401);
  assert.equal((await change(SAM_PASSCODE, 'short')).status, 400);
  assert.equal((await change(undefined, 'a-brand-new-passcode')).status, 400);
  assert.equal((await call('GET', '/accounts', other)).status, 200, 'nothing changed yet');

  assert.equal((await change(SAM_PASSCODE, 'a-brand-new-passcode')).status, 200);
  assert.equal((await call('GET', '/accounts', auth)).status, 200, 'this device stays');
  assert.equal((await call('GET', '/accounts', other)).status, 401);
  assert.equal((await call('GET', '/accounts', owner)).status, 200);
  assert.equal((await login('Sam', SAM_PASSCODE)).status, 401);
  await signIn('Sam', 'a-brand-new-passcode');

  const owners = await change(OWNER_PASSCODE, 'a-brand-new-passcode', owner);
  assert.equal(owners.status, 400);
  assert.match(owners.body.error, /APP_PASSCODE/);
});

test('removing someone ends everything of theirs at once, even while the owner is locked out', async (t) => {
  const { call, owner, addSam, add, login, db, signIn } = await start(t);
  const { id, auth } = await addSam();
  const subscription = { endpoint: 'https://web.push.apple.com/sam', keys: { p256dh: 'k', auth: 'a' } };
  assert.equal((await call('POST', '/push/subscribe', auth, { subscription })).status, 200);
  for (let i = 0; i < 5; i++) await login(undefined, `guess-${i}`);
  assert.equal((await login(undefined, OWNER_PASSCODE)).status, 429);

  // Signing in while being removed: whichever is first, no session is left.
  const late = login('Sam', SAM_PASSCODE);
  assert.equal((await call('DELETE', `/people/${id}`, owner)).status, 200);
  await late;
  assert.equal((await call('GET', '/accounts', auth)).status, 401);
  assert.equal((await login('Sam', SAM_PASSCODE)).status, 401);
  for (const table of ['sessions', 'passkeys', 'push_subscriptions'])
    assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE person_id = ?`).get(id) as { n: number }).n, 0);

  assert.equal((await call('DELETE', `/people/${id}`, owner)).status, 404);
  assert.equal((await call('DELETE', '/people/nobody', owner)).status, 404);
  const { id: ownerId } = db.prepare("SELECT id FROM people WHERE role = 'owner'").get() as { id: number };
  assert.equal((await call('DELETE', `/people/${ownerId}`, owner)).status, 400);
  assert.equal((await add()).status, 429, 'adding needs the passcode, which is locked');
  await assert.rejects(signIn('Sam', SAM_PASSCODE));
});

test('a new passcode for someone: signed out everywhere, no Face ID keys, and only they are told', async (t) => {
  const { call, owner, addSam, signIn, login, db, push } = await start(t);
  const { id, auth } = await addSam();
  const kept = await signIn('Alex', OWNER_PASSCODE);
  db.prepare(
    `INSERT INTO passkeys (id, person_id, public_key, counter, name) VALUES ('sams', ?, 'pk', 0, 'iPhone'), ('owners', 1, 'pk', 0, 'iPhone')`,
  ).run(id);
  const phone = (name: string) => ({
    endpoint: `https://web.push.apple.com/${name}`,
    keys: { p256dh: 'k', auth: 'a' },
  });
  await call('POST', '/push/subscribe', owner, { subscription: phone('owner') });
  await call('POST', '/push/subscribe', auth, { subscription: phone('sam') });

  const next = 'sams-new-passcode';
  const set = (more: object = {}, who = `${id}`, as = owner) =>
    call('POST', `/people/${who}/passcode`, as, { new_passcode: next, passcode: OWNER_PASSCODE, ...more });
  assert.equal((await set({}, `${id}`, auth)).status, 403, 'a member sets nobody’s');
  assert.equal((await set({ passcode: 'wrong-passcode' })).status, 401);
  assert.equal((await set({ passcode: undefined })).status, 400);
  assert.equal((await set({ new_passcode: 'short' })).status, 400);
  assert.equal((await set({ new_passcode: OWNER_PASSCODE })).status, 400);
  assert.equal((await set({}, '1')).status, 400, 'the owner’s is APP_PASSCODE');
  assert.equal((await set({}, '99')).status, 404);
  assert.equal((await call('GET', '/accounts', auth)).status, 200, 'nothing changed yet');
  assert.equal(push.sent.length, 0);

  // Locked out by wrong guesses: the new passcode works at once.
  for (let i = 0; i < 5; i++) await login('Sam', `guess-${i}`);
  assert.equal((await login('Sam', SAM_PASSCODE)).status, 429);
  assert.equal((await set()).status, 200);
  assert.equal((await call('GET', '/accounts', auth)).status, 401);
  assert.equal((await login('Sam', SAM_PASSCODE)).status, 401);
  const back = await signIn('Sam', next);
  assert.equal((await call('GET', '/accounts', kept)).status, 200, 'the owner stays signed in');
  assert.deepEqual(
    db
      .prepare('SELECT id FROM passkeys')
      .all()
      .map((k) => k.id),
    ['owners'],
  );

  assert.deepEqual(
    push.sent.map(([sub, payload]) => [sub.endpoint.split('/').at(-1), JSON.parse(payload).title]),
    [['sam', 'Your passcode was changed']],
  );
  assert.deepEqual((await call('GET', '/push/phones', back)).body, [], 'a lost phone hears nothing more');
  assert.equal((await call('GET', '/push/phones', owner)).body.length, 1);
  const inbox = async (as: string) => (await call('GET', '/alerts', as)).body;
  const told = await inbox(back);
  assert.equal(told.unread, 1);
  assert.match(told.alerts[0].body, /^Alex set a new one for you/);
  assert.deepEqual([(await inbox(owner)).unread, (await inbox(owner)).alerts], [0, []]);
  await call('POST', '/alerts/read', owner);
  assert.equal((await inbox(back)).unread, 1, 'the owner can’t mark it as read');
});

test('a new passcode for someone: a push service that never answers holds nothing up', async (t) => {
  const { call, owner, addSam, signIn, push, services } = await start(t);
  const { id, auth } = await addSam();
  const subscribe = (as: string, name: string) =>
    call('POST', '/push/subscribe', as, {
      subscription: { endpoint: `https://web.push.apple.com/${name}`, keys: { p256dh: 'k', auth: 'a' } },
    });
  await subscribe(auth, 'lost');
  const { send } = push;
  push.send = (...args) => {
    void send(...args);
    return new Promise(() => {});
  };
  const next = 'sams-new-passcode';
  const set = await call('POST', `/people/${id}/passcode`, owner, { new_passcode: next, passcode: OWNER_PASSCODE });
  assert.equal(set.status, 200);
  assert.equal(push.sent.length, 1, 'the lost phone is told');
  push.send = send;
  await subscribe(await signIn('Sam', next), 'new');
  await services.pushService.sendAlerts([{ kind: 'large', title: 'Large charge', body: '$900' }]);
  assert.deepEqual(
    push.sent.slice(1).map(([sub]) => sub.endpoint),
    ['https://web.push.apple.com/new'],
  );
});

test("whose an account is: anyone sets it, it counts the same, and it is everyone's once they are gone", async (t) => {
  const { call, owner, addSam, db, stores } = await start(t);
  const { id, auth } = await addSam();
  const { body: car } = await call('POST', '/manual-accounts', auth, { name: 'Car', kind: 'vehicle', balance: 9000 });
  assert.deepEqual([car.person_id, car.added_by], [null, id]);
  stores.links.upsertLink({
    item_id: 'bank',
    access_token_enc: 'x',
    institution_id: null,
    institution_name: 'Bank',
    kind: 'bank',
    linked_by: id,
  });
  const account = { official_name: null, mask: null, type: 'depository', subtype: 'checking', balance_current: 100 };
  const rest = { balance_available: 100, balance_limit: null, iso_currency_code: 'USD' };
  for (const name of ['mine', 'joint'])
    stores.accounts.upsertSyncedAccount('bank', { account_id: name, name, ...account, ...rest });
  db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount) VALUES
    ('t1', 'mine', '2026-12-01', 'Coffee', 5), ('t2', 'joint', '2026-12-01', 'Rent', 900)`);

  const before = (await call('GET', '/net-worth', owner)).body;
  const setWhose = (account_id: string, person_id: unknown, as = owner) =>
    call('PUT', `/accounts/${account_id}/person`, as, { person_id });
  assert.equal((await setWhose('mine', id)).body.person_id, id);
  assert.equal((await setWhose(car.account_id, 1, auth)).body.person_id, 1);
  for (const bad of [99, `${id}`, undefined, true]) assert.equal((await setWhose('joint', bad)).status, 400);
  assert.equal((await setWhose('none', id)).status, 404);
  assert.deepEqual((await call('GET', '/net-worth', auth)).body, before);

  // A sync and an edit leave it, and who added it.
  stores.accounts.upsertSyncedAccount('bank', { account_id: 'mine', name: 'Renamed', ...account, ...rest });
  await call('PUT', `/manual-accounts/${car.account_id}`, owner, { balance: 8000 });
  const listed = async () =>
    Object.fromEntries(
      (await call('GET', '/accounts', owner)).body.map((a: { name: string; person_id: number; added_by: number }) => [
        a.name,
        [a.person_id, a.added_by],
      ]),
    );
  assert.deepEqual(await listed(), { Renamed: [id, id], joint: [null, id], Car: [1, id] });

  const seen = async (whose: string) => {
    const { status, body } = await call('GET', `/transactions?from=2026-12-01&to=2026-12-31&person=${whose}`, auth);
    return status === 200
      ? body.map((x: { transaction_id: string; account_person_id: number }) => [x.transaction_id, x.account_person_id])
      : status;
  };
  assert.deepEqual(await seen(''), [
    ['t1', id],
    ['t2', null],
  ]);
  assert.deepEqual(await seen('ours'), [['t2', null]]);
  assert.deepEqual(await seen(`${id}`), [['t1', id]]);
  assert.deepEqual(await seen('1'), []);
  assert.equal(await seen('sam'), 400);

  assert.equal((await call('DELETE', `/people/${id}`, owner)).status, 200);
  assert.deepEqual(await listed(), { Renamed: [null, 1], joint: [null, 1], Car: [1, 1] });
  assert.equal(stores.links.getLinkById('bank')?.linked_by, 1);
});

test('who owes whom: each one signs in to their own side of it, and the budget stays the same', async (t) => {
  const { call, owner, addSam, db } = await start(t);
  const { id, auth } = await addSam();
  db.exec(`INSERT INTO items (item_id, access_token_enc) VALUES ('bank', 'x');
    INSERT INTO accounts (account_id, item_id, name, type, person_id) VALUES ('card', 'bank', 'Card', 'credit', 1);
    INSERT INTO transactions (transaction_id, account_id, date, name, amount, category_id)
      VALUES ('t1', 'card', '2026-12-01', 'Dinner', 90, (SELECT id FROM categories WHERE name = 'Dining Out'))`);
  const summary = async () => (await call('GET', '/summary?month=2026-12', owner)).body;
  const before = await summary();
  const seen = async (as: string) =>
    (await call('GET', '/shared', as)).body.map((b: { name: string; balance: number }) => [b.name, b.balance]);
  assert.deepEqual(await seen(owner), [['Sam', 0]]);
  const saved = await call('PUT', '/transactions/t1/share', auth, { person_id: 1, percent: 50 });
  assert.deepEqual([saved.status, saved.body.share.paid_by, saved.body.share.amount], [200, 1, 45]);
  assert.deepEqual([await seen(owner), await seen(auth)], [[['Sam', 45]], [['Alex', -45]]]);
  assert.equal((await call('POST', '/shared/1/payments', auth, { from_id: id, amount: 20 })).status, 201);
  assert.equal((await call('POST', '/shared/1/payments', auth, { from_id: id, amount: 26 })).status, 400);
  assert.deepEqual(await seen(owner), [['Sam', 25]]);
  assert.deepEqual((await call('PUT', `/shared/${id}/split`, owner, { percent: 40 })).body, { percent: 40 });
  const { body: entries } = await call('GET', '/shared/1', auth);
  assert.deepEqual(
    entries.map((e: { kind: string; date: string; charge_amount: number; amount: number }) => [
      e.kind,
      e.date,
      e.charge_amount,
      e.amount,
    ]),
    [
      ['payment', '2026-12-22', null, 20],
      ['cost', '2026-12-01', 90, -45],
    ],
  );
  assert.equal((await call('DELETE', `/shared/payments/${entries[0].id}`, owner)).status, 200);
  assert.equal((await call('DELETE', `/shared/costs/${entries[1].id}`, auth)).status, 200);
  assert.deepEqual(await seen(owner), [['Sam', 0]]);
  for (const path of ['/shared/99', `/shared/${id}`, '/shared/x'])
    assert.equal((await call('GET', path, auth)).status, 404);
  const bulk = { ids: ['t1'], share: { person_id: id, part: 'usual' } };
  assert.equal((await call('PATCH', '/transactions', owner, bulk)).body.changed, 1);
  assert.deepEqual(await seen(auth), [['Alex', -36]]);
  assert.deepEqual(await summary(), before);
});

test('alerts about looking after the server go only to the owner', async (t) => {
  const { call, owner, addSam, services, push } = await start(t);
  const sam = await addSam();
  const phone = (name: string) => ({
    endpoint: `https://web.push.apple.com/${name}`,
    keys: { p256dh: 'k', auth: 'a' },
  });
  await call('POST', '/push/subscribe', owner, { subscription: phone('owner') });
  await call('POST', '/push/subscribe', sam.auth, { subscription: phone('sam') });
  const alerts = (['backup', 'setup', 'large'] as const).map((kind) => ({
    key: kind,
    kind,
    title: kind,
    body: 'Body',
  }));
  await services.pushService.sendAlerts(services.alertService.addAlerts(alerts));
  const sentTo = () =>
    push.sent.splice(0).map(([sub, payload]) => `${sub.endpoint.split('/').at(-1)}: ${JSON.parse(payload).title}`);
  assert.deepEqual(sentTo().sort(), ['owner: backup', 'owner: large', 'owner: setup', 'sam: large']);

  const inbox = async (auth: string) => {
    const { body } = await call('GET', '/alerts', auth);
    return [body.unread, body.alerts.map((a: { kind: string }) => a.kind).sort()];
  };
  assert.deepEqual(await inbox(sam.auth), [1, ['large']]);
  await call('POST', '/alerts/read', sam.auth);
  assert.deepEqual(await inbox(sam.auth), [0, ['large']]);
  assert.deepEqual(await inbox(owner), [2, ['backup', 'large', 'setup']], 'the owner still sees them as new');
  await call('POST', '/alerts/read', owner);
  assert.equal((await inbox(owner))[0], 0);

  const { body: phones } = await call('GET', '/push/phones', sam.auth);
  assert.deepEqual(
    phones.map((p: object) => ({ ...p, created_at: '' })),
    [{ endpoint: phone('sam').endpoint, created_at: '' }],
    'only their own, without the keys',
  );
  assert.deepEqual((await call('POST', '/push/test', sam.auth)).body, { sent: 1 });
  assert.deepEqual(sentTo(), ['sam: Notifications are on']);
});

test('when something breaks, a member is not sent to a screen they do not have', async (t) => {
  const { call, owner, addSam, db } = await start(t);
  const { auth } = await addSam();
  db.exec('DROP TABLE alerts');
  assert.match((await call('GET', '/alerts', auth)).body.error, /person who runs this app can look it up/);
  assert.match((await call('GET', '/alerts', owner)).body.error, /^Something went wrong\. Settings > Recent problems/);
});

// ---- Every route, as a member -----------------------------------------------------------

// A new route goes in one of these two lists: may a member do it?
const OWNER_ROUTES = [
  'DELETE /manual-accounts/:accountId',
  'DELETE /people/:id',
  'DELETE /simplefin/accounts/:accountId',
  'GET /backup',
  'GET /config',
  'GET /people',
  'GET /problems',
  'POST /backup',
  'POST /link/simplefin',
  'POST /people',
  'POST /people/:id/passcode',
  'PUT /config',
];
const MEMBER_ROUTES = [
  'DELETE /items/:itemId', // the ones they linked
  'DELETE /categories/:id',
  'DELETE /fund-contributions/:id',
  'DELETE /funds/:id',
  'DELETE /goals/:id',
  'DELETE /months/:month/apply',
  'DELETE /paybacks/:paybackId',
  'DELETE /passkeys/:id',
  'DELETE /receipts/:receiptId',
  'DELETE /rules/:id',
  'GET /accounts',
  'GET /alerts',
  'GET /ask',
  'GET /bill-calendar',
  'GET /paycheck-plan',
  'GET /budgets/suggested',
  'GET /categories',
  'GET /debt-plan',
  'GET /digest',
  'GET /export/all.json',
  'GET /export/transactions.csv',
  'GET /first-month',
  'GET /forecast',
  'GET /funds',
  'GET /funds/:id/activity',
  'GET /goals',
  'GET /holdings',
  'GET /homes',
  'GET /info',
  'GET /investments',
  'GET /investments/history',
  'GET /items',
  'GET /manual-accounts',
  'GET /month-end-debt',
  'GET /months/:month/suggestions',
  'GET /mortgage-payoff',
  'GET /mortgages',
  'GET /net-worth',
  'GET /owed',
  'GET /owed/matches',
  'GET /passkeys',
  'GET /push/key',
  'GET /push/phones',
  'GET /receipts/:receiptId',
  'GET /recurring',
  'GET /reports/:month',
  'GET /year-review/:year',
  'GET /retirement',
  'GET /rules',
  'GET /rules/preview',
  'GET /rules/suggestions',
  'GET /settings',
  'GET /simplefin',
  'GET /summary',
  'GET /taxes',
  'GET /taxes/:year/export.csv',
  'GET /transactions',
  'GET /transactions/:transactionId/paybacks',
  'GET /transactions/:transactionId/receipts',
  'GET /transactions/:transactionId/rule',
  'GET /transactions/to-check',
  'GET /trends',
  'PATCH /transactions',
  'PATCH /transactions/:transactionId',
  'PATCH /transactions/:transactionId/details',
  'POST /alerts/check',
  'POST /alerts/read',
  'POST /ask',
  'POST /categories',
  'POST /funds',
  'POST /funds/:id/contributions',
  'POST /goals',
  'POST /homes/:accountId/refresh',
  'POST /imports',
  'POST /imports/preview',
  'POST /link/exchange',
  'POST /link/token',
  'POST /logout',
  'POST /manual-accounts',
  'POST /months/:month/apply',
  'POST /owed/:splitId/paybacks',
  'POST /passkey/logout',
  'POST /passkey/register/options',
  'POST /passkey/register/verify',
  'POST /push/subscribe',
  'POST /push/test',
  'POST /push/unsubscribe',
  'POST /receipts/:receiptId/restore',
  'POST /rules',
  'POST /rules/:id/undo',
  'POST /simplefin/held/:heldId',
  'POST /sync',
  'POST /transactions/:transactionId/receipts',
  'POST /transactions/restore',
  'PUT /accounts/:accountId/debt',
  'PUT /accounts/:accountId/kind',
  'PUT /accounts/:accountId/person',
  'PUT /accounts/:accountId/private',
  'PUT /budgets/:month',
  'PUT /budgets/:month/:categoryId',
  'PUT /categories/:id',
  'PUT /funds/:id',
  'PUT /goals/:id',
  'PUT /manual-accounts/:accountId',
  'PUT /mortgages/:accountId/plan',
  'PUT /owed/:splitId/closed',
  'PUT /passcode',
  'PUT /retirement/plan',
  'PUT /rules/:id',
  'PUT /settings',
  'PUT /taxes/:year',
  'PUT /transactions/:transactionId/fund',
  'PUT /transactions/:transactionId/splits',
  'PUT /transactions/:transactionId/splits/:splitId/tax',
  'PUT /transactions/:transactionId/tax',
  'PUT /transactions/checked',
];

type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle: { stack?: Layer[] } };

/** Every /api route the app has, as 'GET /accounts'. The routers are all mounted at /api. */
const getRoutes = (stack: Layer[]): string[] =>
  stack.flatMap(({ route, handle }) => {
    if (handle.stack && !route) return getRoutes(handle.stack);
    if (!route) return [];
    // The web app's page, for every path outside /api.
    if ((route.path as unknown) instanceof RegExp) return [];
    assert.equal(typeof route.path, 'string', 'give each route its own path, so this test sees it');
    const methods = Object.keys(route.methods);
    return methods.map((method) => `${method.toUpperCase()} ${route.path.replace(/^\/api/, '')}`);
  });

const OPEN_ROUTES = [
  'DELETE /shared/costs/:id',
  'DELETE /shared/payments/:id',
  'GET /health',
  'GET /passkey/status',
  'GET /shared',
  'GET /shared/:personId',
  'POST /login',
  'POST /passkey/login/options',
  'POST /passkey/login/verify',
  'POST /shared/:personId/payments',
  'POST /shared/payments/restore',
  'PUT /shared/:personId/split',
  'PUT /transactions/:transactionId/share',
];

test('every route: a member is refused exactly the ones on the owner list', async (t) => {
  const { app, call, addSam, sessionOf } = await start(t);
  const sam = await addSam();
  const routes = getRoutes((app as unknown as { router: { stack: Layer[] } }).router.stack);
  assert.deepEqual(routes.toSorted(), [...OPEN_ROUTES, ...OWNER_ROUTES, ...MEMBER_ROUTES].toSorted());
  for (const route of [...OWNER_ROUTES, ...MEMBER_ROUTES]) {
    const [method, path] = route.split(' ');
    // A new session each time, because one of them signs out.
    const res = await call(method, path.replace(/:\w+/g, 'none'), sessionOf(sam.id), method === 'GET' ? undefined : {});
    const refused = res.status === 403 && res.body.error === ONLY_OWNER;
    assert.equal(refused, OWNER_ROUTES.includes(route), `${route} answered ${res.status}`);
    assert.notEqual(res.status, 401, route);
  }
});

test("changing an account's kind: only the owner may remove its transactions with it", async (t) => {
  const { call, owner, addSam } = await start(t);
  const { auth } = await addSam();
  const change = (as: string, remove: unknown) =>
    call('PUT', '/accounts/none/kind', as, { kind: 'loan', remove_transactions: remove });
  assert.equal((await change(auth, true)).status, 403);
  assert.notEqual((await change(auth, false)).status, 403);
  assert.notEqual((await change(owner, true)).status, 403);
});
