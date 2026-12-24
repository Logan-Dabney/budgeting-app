import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash, generateKeyPairSync, sign } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { getSignedInPerson } from '../../src/api/middleware/auth.ts';
import { buildTestWiring } from '../wiring.ts';
import { SESSION_IDLE_MS } from '../../src/domains/auth/passkey-service.ts';

const ORIGIN = 'https://budget.example.ts.net';
const RP_ID = 'budget.example.ts.net';
const config = { appPasscode: 'test-pass', encryptionKey: randomBytes(32), plaidEnv: 'sandbox' };

// ---- A tiny software "Face ID": just enough WebAuthn to test the server ----

function cbor(value) {
  const head = (major, n) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  };
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (value instanceof Map) {
    return Buffer.concat([head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)])]);
  }
  throw new Error('unsupported');
}

const b64url = (b) => Buffer.from(b).toString('base64url');
const sha256 = (b) => createHash('sha256').update(b).digest();

function fakeAuthenticator({ origin = ORIGIN, rpID = RP_ID, userVerified = true } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = randomBytes(16);
  let counter = 0;
  const flags = (extra) => 0x01 | (userVerified ? 0x04 : 0) | extra;
  const clientData = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

  return {
    id: b64url(credId),
    register(options) {
      const coseKey = cbor(
        new Map([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, Buffer.from(jwk.x, 'base64url')],
          [-3, Buffer.from(jwk.y, 'base64url')],
        ]),
      );
      const authData = Buffer.concat([
        sha256(rpID),
        Buffer.from([flags(0x40)]),
        Buffer.alloc(4),
        Buffer.alloc(16),
        Buffer.from([0, credId.length]),
        credId,
        coseKey,
      ]);
      const attestationObject = cbor(
        new Map([
          ['fmt', 'none'],
          ['attStmt', new Map()],
          ['authData', authData],
        ]),
      );
      return {
        id: b64url(credId),
        rawId: b64url(credId),
        type: 'public-key',
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64url(clientData('webauthn.create', options.challenge)),
          attestationObject: b64url(attestationObject),
          transports: ['internal'],
        },
      };
    },
    login(options) {
      counter++;
      const authData = Buffer.concat([
        sha256(rpID),
        Buffer.from([flags(0)]),
        Buffer.from([counter >> 24, counter >> 16, counter >> 8, counter].map((n) => n & 255)),
      ]);
      const cd = clientData('webauthn.get', options.challenge);
      const signature = sign('sha256', Buffer.concat([authData, sha256(cd)]), privateKey);
      return {
        id: b64url(credId),
        rawId: b64url(credId),
        type: 'public-key',
        clientExtensionResults: {},
        response: { clientDataJSON: b64url(cd), authenticatorData: b64url(authData), signature: b64url(signature) },
      };
    },
  };
}

async function start({ extraConfig = {} } = {}) {
  const db = openDatabase(':memory:');
  let clock = Date.UTC(2026, 11, 3, 18);
  const appConfig = { ...config, ...extraConfig };
  const now = () => new Date(clock);
  const wiring = buildTestWiring(db, { config: appConfig, now });
  const app = createApp({ ...wiring, getConfig: () => appConfig });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, { token = 'test-pass', origin = ORIGIN } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(origin ? { Origin: origin } : {}),
        ...(token ? { Authorization: `${token.startsWith('s_') ? 'Session' : 'Passcode'} ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  return {
    db,
    stores: wiring.stores,
    passkeyService: wiring.services.passkeyService,
    server,
    call,
    advance: (ms) => {
      clock += ms;
    },
  };
}

async function register(call, device) {
  const options = await call('POST', '/api/passkey/register/options', { passcode: 'test-pass' });
  assert.equal(options.status, 200);
  assert.equal(options.body.rp.id, RP_ID);
  assert.equal(options.body.authenticatorSelection.userVerification, 'required');
  return call('POST', '/api/passkey/register/verify', { response: device.register(options.body), name: 'iPhone' });
}

async function unlock(call, device) {
  const options = await call('POST', '/api/passkey/login/options', null, { token: null });
  assert.equal(options.status, 200);
  return call('POST', '/api/passkey/login/verify', { response: device.login(options.body) }, { token: null });
}

test('Face ID: set up with the passcode, then unlock without it', async (t) => {
  const { server, call } = await start();
  t.after(() => server.close());
  const phone = fakeAuthenticator();

  assert.deepEqual((await call('GET', '/api/passkey/status', null, { token: null })).body, {
    enabled: false,
    askName: false,
  });
  // Setting up needs you to be signed in.
  const signedOut = await call('POST', '/api/passkey/register/options', null, { token: null });
  assert.equal(signedOut.status, 401);
  // Not marked as a wrong passcode, so the app shows the lock screen.
  assert.equal(signedOut.body.passcode, undefined);

  const reg = await register(call, phone);
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  assert.equal(reg.body.name, 'iPhone');
  assert.deepEqual((await call('GET', '/api/passkey/status', null, { token: null })).body, {
    enabled: true,
    askName: false,
  });

  const session = await unlock(call, phone);
  assert.equal(session.status, 200, JSON.stringify(session.body));
  assert.match(session.body.token, /^s_/);
  // Adding another key needs the passcode again, even when signed in.
  const asSession = { token: session.body.token };
  assert.equal((await call('POST', '/api/passkey/register/options', null, asSession)).status, 400);
  const wrongPass = await call('POST', '/api/passkey/register/options', { passcode: 'wrong-pass' }, asSession);
  assert.equal(wrongPass.status, 401);
  // Marked, so the app says the passcode was wrong instead of locking.
  assert.equal(wrongPass.body.passcode, true);
  assert.equal((await call('POST', '/api/passkey/register/options', { passcode: 'test-pass' }, asSession)).status, 200);

  // The session token opens the API like the passcode does.
  assert.equal((await call('GET', '/api/accounts', null, { token: session.body.token })).status, 200);
  const keys = (await call('GET', '/api/passkeys', null, { token: session.body.token })).body;
  assert.equal(keys.length, 1);
  assert.ok(keys[0].last_used_at);

  // Locking ends it.
  await call('POST', '/api/passkey/logout', null, { token: session.body.token });
  assert.equal((await call('GET', '/api/accounts', null, { token: session.body.token })).status, 401);
  // An ended session on a passcode check is not marked as a wrong passcode either.
  const ended = await call('POST', '/api/passkey/register/options', { passcode: 'wrong-pass' }, asSession);
  assert.equal(ended.status, 401);
  assert.equal(ended.body.passcode, undefined);
});

test('Face ID: a challenge works once, and a made-up token does nothing', async (t) => {
  const { server, call } = await start();
  t.after(() => server.close());
  const phone = fakeAuthenticator();
  await register(call, phone);

  const options = (await call('POST', '/api/passkey/login/options', null, { token: null })).body;
  const signed = phone.login(options);
  assert.equal((await call('POST', '/api/passkey/login/verify', { response: signed }, { token: null })).status, 200);
  const replay = await call('POST', '/api/passkey/login/verify', { response: signed }, { token: null });
  assert.notEqual(replay.status, 200);
  assert.equal(replay.body.token, undefined);

  // Ended sessions don't count as wrong passcodes, so they can't trigger the lockout.
  const ended = 's_' + randomBytes(32).toString('base64url');
  for (let i = 0; i < 8; i++) {
    assert.equal((await call('GET', '/api/accounts', null, { token: ended })).status, 401);
  }
  assert.equal((await call('GET', '/api/accounts')).status, 200);
});

test('Face ID: refuses a key that was never set up, another site, and no Face ID check', async (t) => {
  const { server, call } = await start();
  t.after(() => server.close());
  const phone = fakeAuthenticator();
  await register(call, phone);

  const stranger = fakeAuthenticator();
  const options = (await call('POST', '/api/passkey/login/options', null, { token: null })).body;
  assert.equal(
    (await call('POST', '/api/passkey/login/verify', { response: stranger.login(options) }, { token: null })).status,
    401,
  );

  // Signed for a different site (the browser would never do this, but the server checks too).
  const phishing = fakeAuthenticator({ origin: 'https://evil.example', rpID: 'evil.example' });
  const regOptions = (await call('POST', '/api/passkey/register/options', { passcode: 'test-pass' })).body;
  const bad = await call('POST', '/api/passkey/register/verify', { response: phishing.register(regOptions) });
  assert.equal(bad.status, 400);

  // Registered without Face ID / passcode on the phone (user not verified).
  const noUv = fakeAuthenticator({ userVerified: false });
  const regOptions2 = (await call('POST', '/api/passkey/register/options')).body;
  assert.equal(
    (await call('POST', '/api/passkey/register/verify', { response: noUv.register(regOptions2) })).status,
    400,
  );

  // Plain http on a real host name isn't allowed.
  assert.equal(
    (await call('POST', '/api/passkey/login/options', null, { token: null, origin: 'http://budget.example.ts.net' }))
      .status,
    400,
  );
});

test('Face ID: APP_ORIGIN pins the site', async (t) => {
  const { server, call } = await start({ extraConfig: { appOrigin: ORIGIN } });
  t.after(() => server.close());
  const phone = fakeAuthenticator();
  assert.equal((await register(call, phone)).status, 200);
  assert.equal(
    (await call('POST', '/api/passkey/login/options', null, { token: null, origin: 'https://other.example' })).status,
    403,
  );
  assert.equal((await unlock(call, phone)).status, 200);
});

test('Face ID: sessions end after 30 idle minutes, and when the key is removed', async (t) => {
  const { server, call, advance } = await start();
  t.after(() => server.close());
  const phone = fakeAuthenticator();
  await register(call, phone);

  const first = (await unlock(call, phone)).body.token;
  advance(SESSION_IDLE_MS - 1000);
  assert.equal((await call('GET', '/api/accounts', null, { token: first })).status, 200); // keeps it alive
  advance(SESSION_IDLE_MS - 1000);
  assert.equal((await call('GET', '/api/accounts', null, { token: first })).status, 200);
  advance(SESSION_IDLE_MS + 1000);
  assert.equal((await call('GET', '/api/accounts', null, { token: first })).status, 401);

  const second = (await unlock(call, phone)).body.token;
  assert.equal((await call('DELETE', `/api/passkeys/${phone.id}`)).status, 200);
  assert.equal((await call('GET', '/api/accounts', null, { token: second })).status, 401);
  assert.deepEqual((await call('GET', '/api/passkey/status', null, { token: null })).body, {
    enabled: false,
    askName: false,
  });
});

// The owner is person 1; adds a member and signs them in.
function addMember({ db, passkeyService }) {
  const { lastInsertRowid } = db
    .prepare("INSERT INTO people (name, role, passcode_hash) VALUES ('Sam', 'member', 'hash')")
    .run();
  const id = Number(lastInsertRowid);
  return { id, token: passkeyService.createPasscodeSession(id, { lasting: true }).token };
}

test('two people: a Face ID key and its sessions belong to the person who set it up', async (t) => {
  const ctx = await start();
  t.after(() => ctx.server.close());
  const { call, passkeyService } = ctx;
  const sam = addMember(ctx);
  const [ownersPhone, samsPhone] = [fakeAuthenticator(), fakeAuthenticator()];
  await register(call, ownersPhone);
  const options = await passkeyService.getRegistrationOptions(sam.id, ORIGIN);
  // A device holds one person's key, so everyone's are left out.
  assert.deepEqual(
    options.excludeCredentials.map((k) => k.id),
    [ownersPhone.id],
  );
  await passkeyService.verifyRegistration(sam.id, ORIGIN, samsPhone.register(options), 'Sam');

  const samsSession = (await unlock(call, samsPhone)).body.token;
  assert.deepEqual(passkeyService.checkSession(samsSession), { id: sam.id, name: 'Sam', role: 'member' });
  assert.equal(passkeyService.checkSession((await unlock(call, ownersPhone)).body.token).role, 'owner');

  const keysOf = async (token) => (await call('GET', '/api/passkeys', null, { token })).body.map((k) => k.id);
  assert.deepEqual(await keysOf(samsSession), [samsPhone.id]);
  assert.deepEqual(await keysOf('test-pass'), [ownersPhone.id]);
  assert.equal((await call('DELETE', `/api/passkeys/${ownersPhone.id}`, null, { token: samsSession })).status, 404);
  assert.equal((await unlock(call, ownersPhone)).status, 200);
});

test("two people: Face ID setup started by one can't be finished in the other's session", async (t) => {
  const ctx = await start();
  t.after(() => ctx.server.close());
  const { call, passkeyService } = ctx;
  const sam = addMember(ctx);
  const phone = fakeAuthenticator();
  const options = await passkeyService.getRegistrationOptions(sam.id, ORIGIN);
  const response = phone.register(options);
  assert.equal((await call('POST', '/api/passkey/register/verify', { response, name: 'Phone' })).status, 400);
  assert.deepEqual((await call('GET', '/api/passkey/status', null, { token: null })).body, {
    enabled: false,
    askName: true,
  });
});

test("two people: the owner signing in, or changing APP_PASSCODE, doesn't sign a member out", async (t) => {
  const ctx = await start();
  t.after(() => ctx.server.close());
  const { call, db, passkeyService } = ctx;
  const sam = addMember(ctx);
  const owner = (await call('POST', '/api/login', { passcode: 'test-pass' }, { token: null })).body.token;
  assert.equal((await call('GET', '/api/accounts', null, { token: sam.token })).status, 200);

  const restarted = buildTestWiring(db, {
    config: { ...config, appPasscode: 'another-pass' },
    now: () => new Date(Date.UTC(2026, 11, 3, 18)),
  }).services.passkeyService;
  assert.equal(restarted.checkSession(owner), undefined);
  assert.equal(restarted.checkSession(sam.token)?.name, 'Sam');

  // A member's own changed passcode does, and so does removing them.
  db.prepare("UPDATE people SET passcode_hash = 'other' WHERE id = ?").run(sam.id);
  assert.equal(passkeyService.checkSession(sam.token), undefined);
  const again = passkeyService.createPasscodeSession(sam.id).token;
  assert.equal(passkeyService.checkSession(again)?.id, sam.id);
  db.prepare('DELETE FROM people WHERE id = ?').run(sam.id);
  assert.equal(passkeyService.checkSession(again), undefined);
});

test("two people: a phone's notifications are the person's who is signed in", async (t) => {
  const ctx = await start();
  t.after(() => ctx.server.close());
  const { call, db } = ctx;
  const sam = addMember(ctx);
  const endpoint = 'https://web.push.apple.com/a';
  const subscription = { endpoint, keys: { p256dh: 'p', auth: 'a' } };
  const whose = () =>
    db
      .prepare('SELECT person_id FROM push_subscriptions')
      .all()
      .map((r) => r.person_id);
  await call('POST', '/api/push/subscribe', { subscription }, { token: sam.token });
  assert.deepEqual(whose(), [sam.id]);
  await call('POST', '/api/push/unsubscribe', { endpoint });
  assert.deepEqual(whose(), [sam.id], "the owner can't turn off someone else's");
  await call('POST', '/api/push/unsubscribe', { endpoint }, { token: sam.token });
  assert.deepEqual(whose(), []);
  await call('POST', '/api/push/subscribe', { subscription });
  assert.deepEqual(whose(), [1]);
});

test('a route that is not behind the sign-in check has no person, and says so', () => {
  assert.throws(() => getSignedInPerson({ locals: {} }), /not behind requireSignIn/);
});

test('Face ID: a key still being checked when a new passcode is set is not saved', async (t) => {
  const { server, call, stores, passkeyService, db } = await start();
  t.after(() => server.close());
  const sam = await call('POST', '/api/people', {
    name: 'Sam',
    starting_passcode: 'sams-own-passcode',
    owner_name: 'Alex',
    passcode: 'test-pass',
  });
  assert.equal(sam.status, 201, JSON.stringify(sam.body));
  const { id } = sam.body;
  const { token } = passkeyService.createPasscodeSession(id);
  const phone = fakeAuthenticator();
  const options = await call('POST', '/api/passkey/register/options', { passcode: 'sams-own-passcode' }, { token });
  assert.equal(options.status, 200, JSON.stringify(options.body));

  // Whoever has the lost phone answers just before the new passcode is saved.
  const save = stores.people.setMemberPasscodeHash.bind(stores.people);
  let answer;
  stores.people.setMemberPasscodeHash = (...args) => {
    answer = passkeyService.verifyRegistration(id, ORIGIN, phone.register(options.body), 'Lost').then(
      () => 'saved',
      (err) => err.status,
    );
    save(...args);
  };
  const set = await call('POST', `/api/people/${id}/passcode`, {
    new_passcode: 'sams-new-passcode',
    passcode: 'test-pass',
  });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(await answer, 401);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM passkeys').get().n, 0);
});
