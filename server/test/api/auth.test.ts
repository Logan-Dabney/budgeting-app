// The sign-in rules called with plain values, without Express: the passcode
// lockout, sessions, the Face ID origin check and the Face ID steps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createPasscodeLock } from '../../src/domains/auth/lockout.ts';
import { relyingParty, SESSION_IDLE_MS, LASTING_IDLE_MS } from '../../src/domains/auth/passkey-service.ts';
import { HttpError } from '../../src/utils/http-errors.ts';
import { readCredentials } from '../../src/api/middleware/auth.ts';
import { buildTestWiring } from '../wiring.ts';

const ORIGIN = 'https://budget.example.ts.net';
const config = { appPasscode: 'correct-horse-battery', encryptionKey: randomBytes(32), appOrigin: '' };

const httpError = (status: number, message?: string) => (err: unknown) => {
  assert.ok(err instanceof HttpError, `expected an HttpError, got ${err}`);
  assert.equal(err.status, status);
  if (message) assert.equal(err.message, message);
  return true;
};

// The one person a new database has.
const OWNER = 1;

test('passcode lock: counts misses for each person, and says when to retry', () => {
  let clock = 1_000_000;
  const logs: string[] = [];
  const lock = createPasscodeLock({
    freeTries: 2,
    baseLockMs: 5000,
    now: () => clock,
    log: (m) => logs.push(m),
  });
  lock.countMiss(1);
  assert.equal(lock.getRetryAfter(1), undefined);
  lock.countMiss(1);
  assert.equal(lock.getRetryAfter(1), 5);
  assert.equal(lock.getRetryAfter(2), undefined, "someone else's sign-in isn't locked");
  lock.clearMisses(2);
  assert.equal(lock.getRetryAfter(1), 5, "someone else's right passcode clears nothing here");
  clock += 2500;
  assert.equal(lock.getRetryAfter(1), 3);
  clock += 2500;
  assert.equal(lock.getRetryAfter(1), undefined);
  assert.equal(logs.length, 1);
  lock.countMiss(1);
  assert.equal(lock.getRetryAfter(1), 10, 'each further miss doubles the wait');
  clock += 10_000;
  lock.clearMisses(1);
  lock.countMiss(1);
  assert.equal(lock.getRetryAfter(1), undefined, 'a right passcode starts the count again');
  lock.countMiss('unknown');
  clock += 61 * 60 * 1000;
  lock.countMiss('unknown');
  assert.equal(lock.getRetryAfter('unknown'), undefined, 'misses are forgotten after an hour');
  assert.equal(logs.length, 2);
  assert.match(logs[0], /^Wrong passcode several times in a row/);
});

test('readCredentials: the scheme in lower case and the rest as the value', () => {
  const req = (value?: string) => ({ get: (name: string) => (name === 'authorization' ? value : undefined) });
  assert.deepEqual(readCredentials(req('Session s_abc')), { scheme: 'session', value: 's_abc' });
  assert.deepEqual(readCredentials(req('PASSCODE two words')), { scheme: 'passcode', value: 'two words' });
  assert.deepEqual(readCredentials(req('Bearer')), { scheme: '', value: '' });
  assert.deepEqual(readCredentials(req(' leading')), { scheme: '', value: '' });
  assert.deepEqual(readCredentials(req()), { scheme: '', value: '' });
});

test('relyingParty: from the Origin header or APP_ORIGIN, https only away from localhost', () => {
  assert.deepEqual(relyingParty(ORIGIN, ''), { origin: ORIGIN, rpID: 'budget.example.ts.net' });
  assert.deepEqual(relyingParty('http://localhost:5173', ''), { origin: 'http://localhost:5173', rpID: 'localhost' });
  assert.deepEqual(relyingParty(undefined, ORIGIN), { origin: ORIGIN, rpID: 'budget.example.ts.net' });
  assert.deepEqual(relyingParty(ORIGIN, ORIGIN), { origin: ORIGIN, rpID: 'budget.example.ts.net' });
  assert.throws(() => relyingParty(undefined, ''), httpError(400, 'Face ID needs the Origin header'));
  assert.throws(() => relyingParty('not a url', ''), httpError(400, 'Bad origin'));
  assert.throws(
    () => relyingParty('http://budget.example.ts.net', ''),
    httpError(400, 'Face ID only works over https'),
  );
  assert.throws(() => relyingParty('https://evil.example', ORIGIN), httpError(403, 'Wrong origin'));
});

test('sessions: made, checked and ended with plain tokens, on the clock given', () => {
  let clock = 1_000_000;
  const db = openDatabase(':memory:');
  const passkeys = buildTestWiring(db, { config, now: () => new Date(clock) }).services.passkeyService;
  const short = passkeys.createPasscodeSession(OWNER);
  assert.equal(short.expiresInSeconds, SESSION_IDLE_MS / 1000);
  const lasting = passkeys.createPasscodeSession(OWNER, { lasting: true });
  assert.equal(lasting.expiresInSeconds, LASTING_IDLE_MS / 1000);
  assert.equal(passkeys.checkSession(short.token)?.role, 'owner');
  assert.equal(passkeys.checkSession(''), undefined);
  assert.equal(passkeys.checkSession('correct-horse-battery'), undefined);

  clock += SESSION_IDLE_MS + 1;
  assert.equal(passkeys.checkSession(short.token), undefined, 'idle too long');
  assert.equal(passkeys.checkSession(lasting.token)?.role, 'owner');
  passkeys.endSession(lasting.token);
  assert.equal(passkeys.checkSession(lasting.token), undefined, 'ended');

  const before = passkeys.createPasscodeSession(OWNER);
  const changed = buildTestWiring(db, {
    config: { ...config, appPasscode: 'another-passcode' },
    now: () => new Date(clock),
  }).services.passkeyService;
  assert.equal(changed.checkSession(before.token), undefined, 'a new APP_PASSCODE ends passcode sessions');
});

test('Face ID steps: plain origin and response in, options or an HttpError out', async () => {
  const db = openDatabase(':memory:');
  const { services, logService } = buildTestWiring(db, { config, now: () => new Date(1_000_000) });
  const passkeys = services.passkeyService;
  assert.deepEqual(passkeys.getPasskeyStatus(), { enabled: false, askName: false });
  assert.deepEqual(passkeys.getPasskeys(OWNER), []);
  assert.equal(passkeys.deletePasskey(OWNER, 'nope'), false);

  await assert.rejects(passkeys.getLoginOptions(ORIGIN), httpError(404, 'Face ID is not set up'));
  await assert.rejects(passkeys.getLoginOptions(undefined), httpError(400, 'Face ID needs the Origin header'));
  await assert.rejects(
    passkeys.verifyLogin(ORIGIN, { id: 'nope' }),
    httpError(401, "This Face ID key isn't registered. Use your passcode."),
  );

  const options = await passkeys.getRegistrationOptions(OWNER, ORIGIN);
  assert.equal(options.rp.id, 'budget.example.ts.net');
  assert.equal(typeof options.challenge, 'string');

  // A response the WebAuthn library can't read becomes a plain 400, and the reason is logged.
  await assert.rejects(
    passkeys.verifyRegistration(OWNER, ORIGIN, { id: 'x' }, 'Phone'),
    httpError(400, "Face ID couldn't be checked. Try again."),
  );
  // Only the console gets the reason: it can hold text from the request.
  assert.deepEqual(logService.lines[0], { level: 'warning', message: "Face ID couldn't be checked." });
  assert.equal(logService.lines[1].level, 'info');
  assert.match(logService.lines[1].message, /^Why Face ID couldn't be checked: ./);
});
