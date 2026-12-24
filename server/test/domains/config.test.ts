// Service settings saved in the app (issue #103): what wins, what is refused, and what happens
// when a saved value can't be used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/app.ts';
import { buildClients, buildServices } from '../../src/wiring.ts';
import { buildStores, tickDeps } from '../wiring.ts';
import { fakeLog, fakePlaid } from '../fakes.ts';
import { scheduledTick } from '../../src/jobs/scheduler.ts';
import { localToday } from '../../src/utils/dates.ts';
import type { IClaudeClient } from '../../src/clients/anthropic/interfaces/claude-client.ts';
import { ConfigService } from '../../src/domains/config/config-service.ts';
import { APP_CONFIG_KEYS } from '../../src/config/app-config.ts';
import { loadConfig } from '../../src/config/config.ts';
import type { Env } from '../../src/config/config.ts';
import { HttpError } from '../../src/utils/http-errors.ts';

const ENV: Env = {
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  APP_PASSCODE: 'a-long-passcode',
  PLAID_CLIENT_ID: 'env-id',
  PLAID_SECRET: 'env-secret',
  PLAID_ENV: 'production',
  ANTHROPIC_API_KEY: 'env-claude',
  RENTCAST_API_KEY: 'env-rentcast',
  BACKUP_DIR: '/backups',
  BACKUP_PASSPHRASE: 'env passphrase 1',
  TIMEZONE: 'America/Chicago',
};

function setUp(env: Env = ENV) {
  const db = openDatabase(':memory:');
  const stores = buildStores(db);
  const build = (e: Env = env) =>
    new ConfigService({
      appConfigStore: stores.appConfig,
      transactionRunner: stores.transactionRunner,
      readonlyLinkStore: stores.links,
      env: e,
    });
  return { stores, store: stores.appConfig, service: build(), build };
}
const stored = (store: ReturnType<typeof setUp>['store']) =>
  Object.fromEntries(store.getAppConfigRows().map((r) => [r.key, r.value]));

test('with nothing saved, the settings are exactly the ones from .env', () => {
  const { service } = setUp();
  assert.deepEqual(service.getConfig(), loadConfig(ENV));
  assert.deepEqual(service.getConfigProblems(), []);
});

test('a saved value wins over .env, at once and after a restart, and null brings .env back', () => {
  const { service, build } = setUp();
  service.saveConfigValues({ PLAID_SECRET: ' app-secret ', TIMEZONE: 'America/New_York', ASK_LIMIT_PER_DAY: '7' });
  for (const s of [service, build()]) {
    const config = s.getConfig();
    assert.equal(config.plaidSecret, 'app-secret', 'saved without the spaces around it');
    assert.equal(config.plaidClientId, 'env-id');
    assert.equal(config.timezone, 'America/New_York');
    assert.deepEqual(config.askLimits, { perHour: 20, perDay: 7 });
  }
  service.saveConfigValues({ PLAID_SECRET: null, BACKUP_HOUR: null });
  assert.equal(service.getConfig().plaidSecret, 'env-secret');
  assert.equal(service.getConfig().timezone, 'America/New_York');
});

test('secrets are encrypted in the database, the rest is plain', () => {
  const { service, store } = setUp();
  const secrets = {
    PLAID_CLIENT_ID: 'app-id-1',
    PLAID_SECRET: 'app-secret-1',
    ANTHROPIC_API_KEY: 'app-claude-1',
    RENTCAST_API_KEY: 'app-rentcast-1',
    BACKUP_PASSPHRASE: 'app passphrase 1',
  };
  service.saveConfigValues({ ...secrets, ANTHROPIC_MODEL: 'claude-x' });
  const rows = stored(store);
  assert.equal(rows.ANTHROPIC_MODEL, 'claude-x');
  for (const [key, value] of Object.entries(secrets)) assert.ok(!rows[key].includes(value), `${key} is encrypted`);
  assert.equal(service.getConfig().backup.passphrase, 'app passphrase 1');
});

test('all changes are saved or none, and an error never repeats the value', () => {
  const { service, store } = setUp();
  const refused = (changes: unknown, message: RegExp, secret?: string) =>
    assert.throws(
      () => service.saveConfigValues(changes),
      (err: unknown) => {
        assert.ok(err instanceof HttpError);
        assert.equal(err.status, 400);
        assert.match(err.message, message);
        if (secret) assert.ok(!err.message.includes(secret), err.message);
        return true;
      },
    );
  refused({ PLAID_SECRET: 'fine', PLAID_ENV: 'staging' }, /PLAID_ENV must be "sandbox" or "production"/, 'staging');
  refused({ ANTHROPIC_API_KEY: 'sk-one\nsk-two' }, /ANTHROPIC_API_KEY must be plain/, 'sk-one');
  refused({ RENTCAST_API_KEY: 'k'.repeat(201) }, /RENTCAST_API_KEY is too long/);
  refused({ 'sk-pasted-in-the-wrong-box': 'x' }, /can't be changed in the app/, 'sk-pasted');
  for (const key of ['ENCRYPTION_KEY', 'APP_PASSCODE', 'HOST', 'DEMO_MODE', 'BACKUP_DIR', 'toString', '__proto__'])
    refused(JSON.parse(`{"${key}":"x"}`), /can't be changed in the app/);
  refused({ PLAID_SECRET: 5 }, /PLAID_SECRET must be text/);
  refused({ PLAID_SECRET: '  ' }, /PLAID_SECRET is empty/);
  for (const nothing of [undefined, null, 'x', [], {}]) refused(nothing, /No settings to save/);
  assert.deepEqual(stored(store), {});
  assert.equal(service.getConfig().plaidSecret, 'env-secret');
});

test('numbers out of range are refused, not moved into it', () => {
  const { service } = setUp();
  const good: Record<string, string[]> = {
    ASK_LIMIT_PER_HOUR: ['1', '20'],
    ASK_LIMIT_PER_DAY: ['1', '100'],
    RENTCAST_MONTHLY_LIMIT: ['0', '50'],
    BACKUP_HOUR: ['0', '23'],
    BACKUP_KEEP_DAILY: ['1', '365'],
    BACKUP_KEEP_MONTHLY: ['0', '120'],
    AUTO_SYNC_HOURS: ['0', '0.25', '168'],
    TIMEZONE: ['UTC', 'America/Denver'],
    PLAID_REDIRECT_URI: ['https://pc.example.ts.net:8443/'],
    VAPID_SUBJECT: ['mailto:me@example.com', 'https://example.com'],
    BACKUP_PASSPHRASE: ['twelve chars'],
  };
  const bad: Record<string, string[]> = {
    // 0 is "no limit": only .env may say that.
    ASK_LIMIT_PER_HOUR: ['0', '21', '-1', '1.5', '1e1'],
    ASK_LIMIT_PER_DAY: ['0', '101'],
    RENTCAST_MONTHLY_LIMIT: ['51', '-1'],
    BACKUP_HOUR: ['24', '99'],
    BACKUP_KEEP_DAILY: ['0', '366'],
    BACKUP_KEEP_MONTHLY: ['121'],
    AUTO_SYNC_HOURS: ['0.1', '169', '-1', 'often', '0x10'],
    TIMEZONE: ['Mars/Base', '+05:00'],
    PLAID_REDIRECT_URI: [
      'http://example.com',
      'example.com',
      'https:example.com',
      'https://a.b/x\ny',
      'https://me:pw@example.com',
    ],
    VAPID_SUBJECT: ['me@example.com', 'http://example.com', 'https://a.b/\r\nX: y'],
    BACKUP_PASSPHRASE: ['eleven char', 'passphräse-long'],
  };
  for (const [key, values] of Object.entries(good))
    for (const v of values) assert.doesNotThrow(() => service.saveConfigValues({ [key]: v }), `${key}=${v}`);
  for (const [key, values] of Object.entries(bad))
    for (const v of values) assert.throws(() => service.saveConfigValues({ [key]: v }), HttpError, `${key}=${v}`);
});

test("saved secrets that can't be read turn their group off instead of falling back to .env", () => {
  const { service, build } = setUp();
  service.saveConfigValues({
    PLAID_SECRET: 'app-secret',
    ANTHROPIC_API_KEY: 'app-claude',
    BACKUP_PASSPHRASE: 'app passphrase 1',
    TIMEZONE: 'America/New_York',
  });
  const after = build({ ...ENV, ENCRYPTION_KEY: Buffer.alloc(32, 8).toString('base64') });
  const config = after.getConfig();
  // Not even the readable client id: half a pair of keys is no use.
  assert.deepEqual([config.plaidClientId, config.plaidSecret], ['', '']);
  assert.equal(config.anthropicApiKey, '');
  assert.equal(config.backup.passphrase, '');
  assert.equal(config.rentcastApiKey, 'env-rentcast', 'nothing saved for it, so .env applies');
  assert.equal(config.timezone, 'America/New_York');
  const byGroup = (a: { group: string }, b: { group: string }) => a.group.localeCompare(b.group);
  assert.deepEqual([...after.getConfigProblems()].sort(byGroup), [
    { group: 'ask', keys: ['ANTHROPIC_API_KEY'] },
    { group: 'backups', keys: ['BACKUP_PASSPHRASE'] },
    { group: 'plaid', keys: ['PLAID_SECRET'] },
  ]);
  // Entering it again, or going back to .env, clears it.
  after.saveConfigValues({ ANTHROPIC_API_KEY: 'new-claude', PLAID_SECRET: null });
  assert.equal(after.getConfig().anthropicApiKey, 'new-claude');
  assert.equal(after.getConfig().plaidSecret, 'env-secret');
  assert.deepEqual(after.getConfigProblems(), [{ group: 'backups', keys: ['BACKUP_PASSPHRASE'] }]);
});

test('a saved limit or keep count that no longer fits turns its group off; a general setting falls back', () => {
  const { store, build } = setUp();
  store.upsertAppConfigValue('ASK_LIMIT_PER_DAY', '0');
  store.upsertAppConfigValue('BACKUP_KEEP_DAILY', 'x');
  store.upsertAppConfigValue('TIMEZONE', 'Mars/Base');
  store.upsertAppConfigValue('SOMETHING_ELSE', 'ignored');
  const service = build();
  assert.equal(service.getConfig().anthropicApiKey, '');
  assert.equal(service.getConfig().backup.passphrase, '');
  assert.equal(service.getConfig().timezone, 'America/Chicago');
  assert.deepEqual(
    service.getConfigProblems().flatMap((p) => p.keys),
    ['ASK_LIMIT_PER_DAY', 'BACKUP_KEEP_DAILY', 'TIMEZONE'],
  );
});

test("a secret copied to another setting's row is not used", () => {
  const { service, store, build } = setUp();
  service.saveConfigValues({ BACKUP_PASSPHRASE: 'app passphrase 1' });
  store.upsertAppConfigValue('ANTHROPIC_API_KEY', stored(store).BACKUP_PASSPHRASE);
  assert.deepEqual(build().getConfigProblems(), [{ group: 'ask', keys: ['ANTHROPIC_API_KEY'] }]);
});

test('demo mode ignores saved settings and refuses to save', () => {
  const { service, build } = setUp();
  service.saveConfigValues({ ANTHROPIC_API_KEY: 'real-key' });
  const demoEnv = { DEMO_MODE: 'true' };
  const demo = build(demoEnv);
  assert.deepEqual(demo.getConfig(), loadConfig(demoEnv));
  assert.throws(
    () => demo.saveConfigValues({ TIMEZONE: 'UTC' }),
    (err: unknown) => err instanceof HttpError && err.status === 403,
  );
});

test('Plaid keys are not required; the encryption key and passcode are', () => {
  const config = loadConfig({ ...ENV, PLAID_CLIENT_ID: '', PLAID_SECRET: '' });
  assert.deepEqual([config.plaidClientId, config.plaidSecret], ['', '']);
  assert.throws(() => loadConfig({ ...ENV, ENCRYPTION_KEY: '' }), /ENCRYPTION_KEY/);
  assert.throws(() => loadConfig({ ...ENV, APP_PASSCODE: '' }), /APP_PASSCODE/);
  assert.equal(APP_CONFIG_KEYS.length, 17);
});

test('an alert says when saved settings are not in use, once a month', () => {
  const { service, build } = setUp();
  service.saveConfigValues({ BACKUP_PASSPHRASE: 'app passphrase 1' });
  assert.deepEqual(service.getConfigAlerts('2026-12-21'), []);
  const after = build({ ...ENV, ENCRYPTION_KEY: Buffer.alloc(32, 8).toString('base64') });
  const [alert, ...rest] = after.getConfigAlerts('2026-12-21');
  assert.deepEqual(rest, []);
  assert.deepEqual([alert.key, alert.kind, alert.title], ['setup-backups-2026-12', 'setup', 'Backups are off']);
  assert.match(alert.body, /No backup is made until it is entered again/);
});

test('missing Plaid keys raise an alert only when a bank is linked', () => {
  const { stores, build } = setUp();
  const noKeys = build({ ...ENV, PLAID_SECRET: '' });
  stores.links.insertManualLinkIfMissing('manual');
  assert.deepEqual(noKeys.getConfigAlerts('2026-12-21'), []);
  stores.links.upsertLink({
    item_id: 'bank',
    access_token_enc: 'x',
    institution_id: null,
    institution_name: 'Bank',
    kind: 'bank',
    linked_by: null,
  });
  assert.deepEqual(
    noKeys.getConfigAlerts('2026-12-21').map((a) => a.key),
    ['setup-plaid-2026-12'],
  );
});

test('a save reaches the clients and services that are already running', async () => {
  const { stores, service } = setUp({ ...ENV, ANTHROPIC_API_KEY: '', RENTCAST_API_KEY: '', PLAID_SECRET: '' });
  const getConfig = () => service.getConfig();
  const clients = buildClients(getConfig);
  const services = buildServices(stores, clients, getConfig, fakeLog());
  assert.equal(services.askService.hasClaudeClient(), false);
  await assert.rejects(services.askService.askQuestion('2026-12-21', 'Hi?'), /needs an Anthropic API key/);
  assert.equal(services.homeValueService.hasHomeValueLookups(), false);
  await assert.rejects(services.linkService.createLinkToken('bank'), /Plaid keys are missing/);
  const offline = clients.getPlaid();
  assert.equal(clients.getPlaid(), offline, 'the same client until something is saved');

  service.saveConfigValues({
    ANTHROPIC_API_KEY: 'k1',
    RENTCAST_API_KEY: 'k2',
    RENTCAST_MONTHLY_LIMIT: '5',
    PLAID_SECRET: 'k3',
    VAPID_SUBJECT: 'mailto:me@example.com',
  });
  assert.equal(services.askService.hasClaudeClient(), true);
  assert.equal(services.homeValueService.hasHomeValueLookups(), true);
  assert.equal(services.homeValueService.getRentcastUsage('2026-12-21').limit, 5);
  assert.notEqual(clients.getPlaid(), offline);
  assert.equal(services.pushService.getVapidKeys().subject, 'mailto:me@example.com');
});

test('the time zone and backup settings in the running app follow a save', async (t) => {
  const { stores, service } = setUp({ ...ENV, BACKUP_PASSPHRASE: '' });
  const getConfig = () => service.getConfig();
  // Morning in Chicago, already the next day in Kiritimati (UTC+14).
  const now = () => new Date('2026-12-21T12:00:00Z');
  const services = buildServices(stores, buildClients(getConfig), getConfig, fakeLog(), now);
  const app = createApp({ stores, services, configService: service, logService: fakeLog(), getConfig });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const get = async (path: string) => {
    const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      headers: { Authorization: `Passcode ${ENV.APP_PASSCODE}` },
    });
    return (await res.json()) as Record<string, unknown>;
  };
  assert.deepEqual((await get('/info')).today, '2026-12-21');
  assert.equal((await get('/backup')).enabled, false);
  service.saveConfigValues({ TIMEZONE: 'Pacific/Kiritimati', BACKUP_PASSPHRASE: 'app passphrase 1' });
  const info = await get('/info');
  assert.deepEqual([info.timezone, info.today], ['Pacific/Kiritimati', '2026-12-22']);
  assert.equal((await get('/backup')).enabled, true);
});

test('a lowered Ask limit applies through the route', async (t) => {
  const { stores, service } = setUp();
  const getConfig = () => service.getConfig();
  const clients = { ...buildClients(getConfig), getClaude: () => ({}) as IClaudeClient };
  const services = buildServices(stores, clients, getConfig, fakeLog());
  services.askService.askQuestion = async () => ({ answer: 'ok' }) as never;
  const server = createApp({ stores, services, configService: service, logService: fakeLog(), getConfig }).listen(
    0,
    '127.0.0.1',
  );
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const ask = async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/ask`, {
      method: 'POST',
      headers: { Authorization: `Passcode ${ENV.APP_PASSCODE}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Hi?' }),
    });
    await res.text();
    return res.status;
  };
  assert.deepEqual([await ask(), await ask()], [200, 200]);
  service.saveConfigValues({ ASK_LIMIT_PER_HOUR: '2' });
  assert.equal(await ask(), 429, 'the two already asked count towards the new limit');
  service.saveConfigValues({ ASK_LIMIT_PER_HOUR: '3' });
  assert.equal(await ask(), 200);
});

test('linking and syncing use the Plaid client, redirect address and time zone in effect', async () => {
  const { stores, service } = setUp();
  const getConfig = () => service.getConfig();
  const used: string[] = [];
  const makePlaid = (name: string) =>
    fakePlaid({
      link: {
        createLinkToken: async (options) => {
          used.push(`${name} link ${(options as { redirect_uri?: string }).redirect_uri}`);
          return { link_token: 't', expiration: '' };
        },
        exchangePublicToken: async () => ({ item_id: 'broker', access_token: 'token' }),
      },
      sync: {
        holdings: async () => ({ accounts: [], holdings: [], securities: [] }) as never,
        investmentTransactions: async (_token, { end }) => {
          used.push(`${name} sync ${end}`);
          return { investment_transactions: [], securities: [], total_investment_transactions: 0 } as never;
        },
      },
    });
  let plaid = makePlaid('old');
  const services = buildServices(stores, { ...buildClients(getConfig), getPlaid: () => plaid }, getConfig, fakeLog());
  // These two zones are 25 hours apart, so never on the same day.
  service.saveConfigValues({ TIMEZONE: 'Pacific/Pago_Pago' });
  const before = localToday('Pacific/Pago_Pago', new Date());
  await services.linkService.linkConnection({ publicToken: 'p', kind: 'investments', linkedBy: 1 });
  assert.deepEqual(used.splice(0), [`old sync ${before}`]);

  plaid = makePlaid('new');
  service.saveConfigValues({ TIMEZONE: 'Pacific/Kiritimati', PLAID_REDIRECT_URI: 'https://budget.example.com/' });
  await services.linkService.createLinkToken('bank');
  const after = localToday('Pacific/Kiritimati', new Date());
  await services.syncService.syncAllConnections('auto');
  assert.deepEqual(used, ['new link https://budget.example.com/', `new sync ${after}`]);
});

test('demo mode never makes a client for a paid service, even with real keys', () => {
  const clients = buildClients(() => loadConfig({ ...ENV, DEMO_MODE: 'true' }));
  assert.equal(clients.getClaude(), null);
  assert.equal(clients.getRentcast(), null);
});

test('the scheduled job raises the alert about settings once', async () => {
  const { stores, build } = setUp();
  const configService = build({ ...ENV, PLAID_SECRET: '', RENTCAST_API_KEY: '', BACKUP_DIR: '' });
  const getConfig = () => configService.getConfig();
  const services = buildServices(
    stores,
    buildClients(getConfig),
    getConfig,
    fakeLog(),
    () => new Date('2026-12-22T18:00:00Z'),
  );
  stores.links.upsertLink({
    item_id: 'bank',
    access_token_enc: 'x',
    institution_id: null,
    institution_name: 'Bank',
    kind: 'bank',
    linked_by: null,
  });
  const tick = async () => {
    const created = await scheduledTick({
      ...tickDeps({ stores, services, configService, logService: fakeLog() }),
      getConfig,
    });
    return created.filter((a) => a.kind === 'setup').map((a) => a.key);
  };
  assert.deepEqual(await tick(), ['setup-plaid-2026-12']);
  assert.deepEqual(await tick(), []);
});
