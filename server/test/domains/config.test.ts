// Service settings saved in the app (issue #103): what wins, what is refused, and what happens
// when a saved value can't be used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildStores } from '../wiring.ts';
import { ConfigService } from '../../src/domains/config/config-service.ts';
import { APP_CONFIG_KEYS } from '../../src/config/app-config.ts';
import { loadConfig, parseConfig } from '../../src/config/config.ts';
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
    new ConfigService({ appConfigStore: stores.appConfig, transactionRunner: stores.transactionRunner, env: e });
  return { db, store: stores.appConfig, service: build(), build };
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

test('the server still refuses to start without Plaid keys in .env', () => {
  const noPlaid = { ...ENV, PLAID_CLIENT_ID: '' };
  assert.throws(() => loadConfig(noPlaid), /PLAID_CLIENT_ID/);
  assert.equal(parseConfig(noPlaid).plaidClientId, '');
  assert.equal(APP_CONFIG_KEYS.length, 17);
});
