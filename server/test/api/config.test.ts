// GET and PUT /api/config (issue #103): what is shown, when the passcode is asked for, and what
// has to be confirmed.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/app.ts';
import { openDatabase } from '../../src/db/index.ts';
import { buildClients, buildConfigService, buildServices } from '../../src/wiring.ts';
import { buildStores } from '../wiring.ts';
import type { Env } from '../../src/config/config.ts';
import { encrypt } from '../../src/utils/crypto.ts';
import { APP_CONFIG_KEYS } from '../../src/config/app-config.ts';
import type { ConfigSetting, ConfigSettings } from '../../../shared/types/config.ts';

const MINUTE = 60 * 1000;
const PASSCODE = 'a-long-passcode';
const ENV: Env = {
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  APP_PASSCODE: PASSCODE,
  PLAID_CLIENT_ID: 'env-client-id-1111',
  PLAID_SECRET: 'env-secret-2222',
  PLAID_ENV: 'production',
  RENTCAST_API_KEY: 'short',
  BACKUP_PASSPHRASE: 'env passphrase 3333',
};

type Answer = {
  status: number;
  body: { error?: string; needs?: string; passcode?: boolean; banks?: string[]; token: string } & ConfigSettings;
};

async function start(t: TestContext, env: Env = ENV) {
  let clock = Date.UTC(2026, 11, 22, 18);
  const now = () => new Date(clock);
  const stores = buildStores(openDatabase(':memory:'));
  const configService = buildConfigService(stores, env);
  const getConfig = () => configService.getConfig();
  const services = buildServices(stores, buildClients(getConfig), getConfig, now);
  const guardOptions = { now: () => clock, log: () => {} };
  const server = createApp({ stores, services, configService, getConfig, now, guardOptions }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const logs = t.mock.method(console, 'log', () => {});
  const { port } = server.address() as AddressInfo;
  const send = async (method: string, path: string, auth: string, body?: unknown): Promise<Answer> => {
    const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Answer['body'] };
  };
  const signIn = async () => {
    const { token } = (await send('POST', '/login', '', { passcode: env.APP_PASSCODE ?? 'demo-passcode' })).body;
    const auth = `Session ${token}`;
    return {
      auth,
      get: () => send('GET', '/config', auth),
      save: (values: unknown, more: object = {}) => send('PUT', '/config', auth, { values, ...more }),
      lock: () => send('POST', '/logout', auth, {}),
    };
  };
  const linkBank = (id: string, name: string) =>
    stores.links.upsertLink({
      item_id: id,
      access_token_enc: 'x',
      institution_id: null,
      institution_name: name,
      kind: 'bank',
    });
  return { stores, configService, send, signIn, linkBank, logs, advance: (ms: number) => (clock += ms) };
}
const find = (body: ConfigSettings, key: string) => body.settings.find((s) => s.key === key) as ConfigSetting;

test('it needs sign-in, and shows where each value comes from but never a secret', async (t) => {
  const { send, signIn } = await start(t);
  assert.equal((await send('GET', '/config', '')).status, 401);
  assert.equal((await send('PUT', '/config', '', { values: { TIMEZONE: 'UTC' }, passcode: PASSCODE })).status, 401);
  const { get, save } = await signIn();
  await save({ PLAID_SECRET: 'app-secret-9876', ASK_LIMIT_PER_DAY: '7' }, { passcode: PASSCODE });
  const { body } = await get();
  assert.equal(body.editable, true);
  assert.deepEqual(
    body.settings.map((s) => s.key),
    APP_CONFIG_KEYS,
  );
  assert.deepEqual(find(body, 'PLAID_SECRET'), {
    key: 'PLAID_SECRET',
    group: 'plaid',
    secret: true,
    needsPasscode: true,
    source: 'app',
    inEnv: true,
    unusable: false,
    last4: '9876',
  });
  assert.deepEqual([find(body, 'PLAID_CLIENT_ID').source, find(body, 'PLAID_CLIENT_ID').last4], ['env', '1111']);
  assert.deepEqual(
    [find(body, 'ANTHROPIC_API_KEY').source, find(body, 'ANTHROPIC_API_KEY').last4],
    ['default', undefined],
  );
  assert.deepEqual([find(body, 'ASK_LIMIT_PER_DAY').value, find(body, 'ASK_LIMIT_PER_HOUR').value], ['7', '20']);
  assert.equal(find(body, 'RENTCAST_API_KEY').last4, undefined, 'a short key shows nothing');
  assert.deepEqual([find(body, 'BACKUP_PASSPHRASE').source, find(body, 'BACKUP_PASSPHRASE').last4], ['env', undefined]);
  const text = JSON.stringify(body);
  for (const secret of ['app-secret', 'env-', 'short', '3333', '2222']) assert.ok(!text.includes(secret), secret);
});

test('the passcode is asked for once, then not for 10 minutes, in that session only', async (t) => {
  const { signIn, advance, configService } = await start(t);
  const phone = await signIn();
  const laptop = await signIn();
  const first = await phone.save({ ANTHROPIC_API_KEY: 'key-1' });
  assert.deepEqual([first.status, first.body.needs], [403, 'passcode'], 'signing in does not count');
  assert.equal(configService.getConfig().anthropicApiKey, '');
  assert.equal((await phone.save({ ANTHROPIC_API_KEY: 'key-1' }, { passcode: PASSCODE })).status, 200);
  assert.equal(configService.getConfig().anthropicApiKey, 'key-1');
  advance(9 * MINUTE);
  assert.equal((await phone.save({ ANTHROPIC_API_KEY: 'key-2' })).status, 200);
  assert.equal((await laptop.save({ ANTHROPIC_API_KEY: 'key-3' })).status, 403);
  advance(1 * MINUTE);
  assert.equal((await phone.save({ ANTHROPIC_API_KEY: 'key-3' })).status, 403, 'a save does not make it longer');
  assert.equal(configService.getConfig().anthropicApiKey, 'key-2');
});

test('the 10 minutes end when the app is locked, or the clock is set back', async (t) => {
  const { signIn, advance } = await start(t);
  const phone = await signIn();
  await phone.save({ RENTCAST_MONTHLY_LIMIT: '3' }, { passcode: PASSCODE });
  advance(-MINUTE);
  assert.equal((await phone.save({ RENTCAST_MONTHLY_LIMIT: '4' })).status, 403);
  advance(2 * MINUTE);
  assert.equal((await phone.save({ RENTCAST_MONTHLY_LIMIT: '4' })).status, 403, 'and does not open again');
  await phone.save({ RENTCAST_MONTHLY_LIMIT: '4' }, { passcode: PASSCODE });
  await phone.lock();
  assert.equal((await phone.save({ RENTCAST_MONTHLY_LIMIT: '5' })).status, 401);
  assert.equal((await (await signIn()).save({ RENTCAST_MONTHLY_LIMIT: '5' })).status, 403);
});

test('only settings that can do harm ask for the passcode', async (t) => {
  const { signIn } = await start(t);
  const { get, save } = await signIn();
  const { body } = await get();
  assert.deepEqual(
    body.settings.filter((s) => !s.needsPasscode).map((s) => s.key),
    ['BACKUP_HOUR', 'AUTO_SYNC_HOURS', 'TIMEZONE', 'VAPID_SUBJECT'],
  );
  const free = { BACKUP_HOUR: '4', AUTO_SYNC_HOURS: '12', TIMEZONE: 'UTC', VAPID_SUBJECT: 'mailto:me@example.com' };
  assert.equal((await save(free)).status, 200);
  assert.equal((await save({ TIMEZONE: 'UTC', BACKUP_KEEP_DAILY: '1' })).status, 403, 'one that does is enough');
  assert.equal((await save({ BACKUP_PASSPHRASE: null })).status, 403, 'removing counts too');
});

test('wrong passcodes share the lockout with sign-in', async (t) => {
  const { signIn, send, configService } = await start(t);
  const { save } = await signIn();
  for (let i = 0; i < 2; i++) assert.equal((await send('POST', '/login', '', { passcode: 'nope' })).status, 401);
  for (let i = 0; i < 3; i++) {
    const wrong = await save({ ANTHROPIC_API_KEY: 'key-1' }, { passcode: 'nope' });
    assert.deepEqual([wrong.status, wrong.body.passcode], [401, true]);
  }
  assert.equal((await save({ ANTHROPIC_API_KEY: 'key-1' }, { passcode: PASSCODE })).status, 429);
  assert.equal((await send('POST', '/login', '', { passcode: PASSCODE })).status, 429);
  assert.equal(configService.getConfig().anthropicApiKey, '');
});

test('a session sent the way old app versions did is still asked', async (t) => {
  const { signIn, send } = await start(t);
  const { auth } = await signIn();
  const old = auth.replace('Session', 'Bearer');
  const values = { ASK_LIMIT_PER_DAY: '9' };
  assert.equal((await send('PUT', '/config', old, { values })).status, 403);
  assert.equal((await send('PUT', '/config', old, { values, passcode: PASSCODE })).status, 200);
  assert.equal((await send('PUT', '/config', `Bearer ${PASSCODE}`, { values })).status, 200);
});

test('a script that sends the passcode itself is not asked again', async (t) => {
  const { send } = await start(t);
  assert.equal(
    (await send('PUT', '/config', `Passcode ${PASSCODE}`, { values: { ASK_LIMIT_PER_DAY: '9' } })).status,
    200,
  );
});

test('a bad value is refused before the passcode, without repeating it, and nothing is saved', async (t) => {
  const { signIn, stores, logs } = await start(t);
  const { save } = await signIn();
  for (const values of [
    { ANTHROPIC_API_KEY: 'sk oops', TIMEZONE: 'UTC' },
    { TIMEZONE: 'sk-oops' },
    { 'sk-oops': 'x' },
    { ENCRYPTION_KEY: 'sk-oops' },
    { APP_PASSCODE: 'sk-oops-sk-oops' },
    { TIMEZONE: 5 },
    {},
    [],
    null,
    undefined,
  ]) {
    const { status, body } = await save(values);
    assert.equal(status, 400, JSON.stringify(values));
    assert.doesNotMatch(body.error ?? '', /oops/);
  }
  assert.deepEqual(stores.appConfig.getAppConfigRows(), []);
  await save({ ANTHROPIC_API_KEY: 'sk-oops' }, { passcode: PASSCODE });
  const logged = logs.mock.calls.map((c) => c.arguments.join(' ')).join('\n');
  assert.match(logged, /Settings changed in the app: ANTHROPIC_API_KEY/);
  assert.doesNotMatch(logged, /oops/);
});

test('changing the Plaid client id or environment names the linked banks and waits for a yes', async (t) => {
  const { signIn, linkBank, stores, configService } = await start(t);
  const { save } = await signIn();
  const change = { PLAID_CLIENT_ID: 'app-client-id', PLAID_SECRET: 'app-secret' };
  stores.links.insertManualLinkIfMissing('manual');
  assert.equal((await save(change, { passcode: PASSCODE })).status, 200, 'no banks, nothing to confirm');
  linkBank('a', 'First Bank');
  linkBank('b', 'Second Bank');
  assert.equal((await save({ PLAID_SECRET: 'rotated-secret' })).status, 200, 'a new secret alone is safe');
  assert.equal((await save({ ...change, PLAID_ENV: 'production' })).status, 200, 'the same account as now');

  const asked = await save({ PLAID_ENV: 'sandbox', PLAID_SECRET: 'sandbox-secret' });
  assert.deepEqual(
    [asked.status, asked.body.needs, asked.body.banks],
    [409, 'confirmBanks', ['First Bank', 'Second Bank']],
  );
  assert.equal(configService.getConfig().plaidEnv, 'production');
  assert.equal((await save({ PLAID_CLIENT_ID: null, PLAID_SECRET: null })).status, 409, 'going back to .env too');
  assert.equal((await save({ PLAID_CLIENT_ID: null, PLAID_SECRET: null }, { confirmBanks: 'yes' })).status, 409);
  assert.equal((await save({ PLAID_CLIENT_ID: null, PLAID_SECRET: null }, { confirmBanks: true })).status, 200);
  assert.equal(configService.getConfig().plaidClientId, 'env-client-id-1111');
});

test('a new client id or environment needs its secret with it', async (t) => {
  const { signIn } = await start(t);
  const { save } = await signIn();
  for (const values of [{ PLAID_CLIENT_ID: 'other' }, { PLAID_ENV: 'sandbox' }]) {
    const { status, body } = await save(values, { passcode: PASSCODE });
    assert.equal(status, 400);
    assert.match(body.error ?? '', /PLAID_SECRET is needed too/);
  }
  assert.equal((await save({ PLAID_REDIRECT_URI: 'https://me.example.com/' }, { passcode: PASSCODE })).status, 200);
});

test("removing the app's secret never leaves the one in .env with another account", async (t) => {
  const { signIn, linkBank, configService } = await start(t);
  const { save } = await signIn();
  linkBank('a', 'First Bank');
  const yes = { passcode: PASSCODE, confirmBanks: true };
  const paired = await save({ PLAID_CLIENT_ID: 'other', PLAID_SECRET: null }, yes);
  assert.equal(paired.status, 400);
  assert.match(paired.body.error ?? '', /PLAID_SECRET in \.env goes with/);
  assert.equal((await save({ PLAID_CLIENT_ID: 'other', PLAID_SECRET: 'other-secret' }, yes)).status, 200);
  assert.equal((await save({ PLAID_SECRET: null }, yes)).status, 400);
  assert.equal(configService.getConfig().plaidSecret, 'other-secret');
  assert.equal((await save({ PLAID_CLIENT_ID: null, PLAID_SECRET: null }, yes)).status, 200);
  assert.equal(configService.getConfig().plaidSecret, 'env-secret-2222');
});

test('the same holds when the saved Plaid keys cannot be read', async (t) => {
  for (const unreadable of [['PLAID_SECRET'], ['PLAID_CLIENT_ID', 'PLAID_SECRET']] as const) {
    const { signIn, linkBank, stores } = await start(t);
    const { save } = await signIn();
    linkBank('a', 'First Bank');
    const yes = { passcode: PASSCODE, confirmBanks: true };
    await save({ PLAID_CLIENT_ID: 'app-id', PLAID_SECRET: 'app-secret' }, yes);
    for (const key of unreadable) stores.appConfig.upsertAppConfigValue(key, 'garbage');
    assert.equal((await save({ PLAID_CLIENT_ID: 'other' })).status, 400);
    assert.equal((await save({ PLAID_SECRET: null }, yes)).status, 400);
    assert.equal((await save({ PLAID_CLIENT_ID: 'other', PLAID_SECRET: 'x' })).status, 409);
  }
});

test('an unusable redirect address can be put right alone', async (t) => {
  const { signIn, stores } = await start(t);
  const { save } = await signIn();
  stores.appConfig.upsertAppConfigValue('PLAID_REDIRECT_URI', 'garbage');
  assert.equal((await save({ TIMEZONE: 'UTC' })).status, 200, 'any save reads it, which turns Plaid off');
  assert.equal((await save({ PLAID_REDIRECT_URI: null }, { passcode: PASSCODE })).status, 200);
});

test('with Plaid off, other keys still ask about linked banks', async (t) => {
  const { signIn, linkBank } = await start(t, { ...ENV, PLAID_CLIENT_ID: '', PLAID_SECRET: '' });
  linkBank('a', 'First Bank');
  const { save } = await signIn();
  const keys = { PLAID_CLIENT_ID: 'app-client-id', PLAID_SECRET: 'app-secret' };
  assert.equal((await save(keys, { passcode: PASSCODE })).status, 409);
  assert.equal((await save(keys, { confirmBanks: true })).status, 200);
});

test('a failed write undoes the whole save', async (t) => {
  const { signIn, stores, configService } = await start(t);
  const { save } = await signIn();
  const upsert = stores.appConfig.upsertAppConfigValue.bind(stores.appConfig);
  t.mock.method(console, 'error', () => {});
  t.mock.method(stores.appConfig, 'upsertAppConfigValue', (key: string, value: string) => {
    if (key === 'TIMEZONE') throw new Error('disk full');
    upsert(key as 'TIMEZONE', value);
  });
  assert.equal((await save({ AUTO_SYNC_HOURS: '12', TIMEZONE: 'UTC' })).status, 500);
  assert.deepEqual(stores.appConfig.getAppConfigRows(), []);
  assert.equal(configService.getConfig().autoSyncHours, 6);
});

test('a saved value that cannot be read is said to be, and entering it again puts it right', async (t) => {
  const { signIn, stores, configService } = await start(t);
  const { save } = await signIn();
  await save({ ANTHROPIC_API_KEY: 'key-1' }, { passcode: PASSCODE });
  stores.appConfig.upsertAppConfigValue('ANTHROPIC_API_KEY', 'garbage');
  const { body } = await save({ TIMEZONE: 'UTC' });
  const setting = find(body, 'ANTHROPIC_API_KEY');
  assert.deepEqual([setting.source, setting.unusable, setting.last4], ['app', true, undefined]);
  assert.equal(configService.getConfig().anthropicApiKey, '');
  assert.equal(find((await save({ ANTHROPIC_API_KEY: 'key-2' })).body, 'ANTHROPIC_API_KEY').unusable, false);
  assert.equal(configService.getConfig().anthropicApiKey, 'key-2');
});

test('demo mode shows nothing and saves nothing, even with the passcode', async (t) => {
  const { signIn, stores } = await start(t, { ...ENV, DEMO_MODE: 'true' });
  const { get, save } = await signIn();
  assert.deepEqual((await get()).body, { editable: false, settings: [] });
  const { status, body } = await save({ TIMEZONE: 'UTC' }, { passcode: PASSCODE, confirmBanks: true });
  assert.deepEqual([status, body.error], [403, "Settings can't be changed in demo mode."]);
  assert.deepEqual(stores.appConfig.getAppConfigRows(), []);
});

test('the setup steps know what to show: whether they are hidden, and which banks are made up', async (t) => {
  const { signIn, send, stores } = await start(t);
  const { auth } = await signIn();
  const get = async (path: string) => (await send('GET', path, auth)).body as unknown;
  const hidden = async () => ((await get('/settings')) as { setupCardHidden: boolean }).setupCardHidden;
  assert.equal(await hidden(), false);
  assert.equal((await send('PUT', '/settings', auth, { setupCardHidden: true })).status, 200);
  assert.equal(await hidden(), true);
  stores.links.upsertLink({
    item_id: 'test',
    access_token_enc: encrypt('access-sandbox-1', Buffer.alloc(32, 7)),
    institution_id: null,
    institution_name: 'Test bank',
    kind: 'bank',
  });
  const items = (await get('/items')) as { item_id: string; sandbox: boolean }[];
  assert.deepEqual(
    items.map((i) => [i.item_id, i.sandbox]),
    [['test', true]],
  );
});
