import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebPushError } from 'web-push';
import type { PushSubscription } from 'web-push';
import { openDatabase } from '../../src/db/index.ts';
import { createPushClient, checkVapidKeys, generateVapidKeys } from '../../src/clients/web-push/push-client.ts';
import type { PushLibrary } from '../../src/clients/web-push/types/push-client.ts';
import { isPushEndpoint } from '../../src/domains/alerts/push-service.ts';
import type { VapidConfig } from '../../src/domains/alerts/types/push.ts';
import { buildTestWiring } from '../wiring.ts';
import { createApp } from '../../src/app.ts';
import { fakePush } from '../fakes.ts';

const KEYS = { subject: 'mailto:me@example.com', publicKey: 'pub', privateKey: 'priv' };
const sub = (endpoint: string): PushSubscription => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } });

// A stand-in for the web-push library that records calls; `fail` names
// endpoints that answer with an HTTP status, the way the library rejects.
function fakeLibrary(fail: Record<string, number> = {}) {
  const calls: { vapid: unknown[][]; sent: unknown[][] } = { vapid: [], sent: [] };
  const library: PushLibrary = {
    setVapidDetails: (...args) => void calls.vapid.push(args),
    sendNotification: async (subscription, payload, options) => {
      calls.sent.push([subscription, payload, options]);
      const status = fail[subscription.endpoint];
      if (status) throw new WebPushError('Push failed', status, {}, '', subscription.endpoint);
      return { statusCode: 201, body: '', headers: {} };
    },
  };
  return { library, calls };
}

test('push client: signs each notification with the given keys, kept for a day', async () => {
  const { library, calls } = fakeLibrary();
  const client = createPushClient(library);
  await client.send(sub('https://fcm.googleapis.com/a'), '{"title":"Hi"}', KEYS);
  assert.deepEqual(calls.vapid, [], 'no keys are set for the whole library');
  assert.deepEqual(calls.sent, [
    [
      sub('https://fcm.googleapis.com/a'),
      '{"title":"Hi"}',
      { TTL: 60 * 60 * 24, vapidDetails: { subject: 'mailto:me@example.com', publicKey: 'pub', privateKey: 'priv' } },
    ],
  ]);
});

test('push client: a 404 or 410 from the push service reaches the caller with its status', async () => {
  for (const status of [404, 410]) {
    const { library } = fakeLibrary({ 'https://fcm.googleapis.com/gone': status });
    const client = createPushClient(library);
    await assert.rejects(client.send(sub('https://fcm.googleapis.com/gone'), '{}', KEYS), (err) => {
      assert.ok(err instanceof WebPushError);
      assert.equal(err.statusCode, status);
      return true;
    });
  }
});

test('push client with the push service: a gone subscription is forgotten, others still get it', async () => {
  const db = openDatabase(':memory:');
  const { pushSubscriptions } = buildTestWiring(db).stores;
  for (const endpoint of [
    'https://fcm.googleapis.com/ok',
    'https://fcm.googleapis.com/gone',
    'https://fcm.googleapis.com/down',
  ]) {
    pushSubscriptions.upsertPushSubscription(endpoint, JSON.stringify(sub(endpoint)));
  }
  const { library } = fakeLibrary({ 'https://fcm.googleapis.com/gone': 410, 'https://fcm.googleapis.com/down': 500 });
  const errors: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void errors.push(args);
  try {
    const config = { vapidSubject: KEYS.subject, vapidPublicKey: KEYS.publicKey, vapidPrivateKey: KEYS.privateKey };
    const push = buildTestWiring(db, { push: createPushClient(library), config }).services.pushService;
    const result = await push.sendAlerts([{ kind: 'test', title: 'T', body: 'B' }]);
    assert.equal(result.sent, 1);
  } finally {
    console.error = original;
  }
  // 410 removes the subscription; a 500 is logged and the subscription kept.
  assert.deepEqual(
    pushSubscriptions
      .getPushSubscriptions()
      .map((s) => s.endpoint)
      .sort(),
    ['https://fcm.googleapis.com/down', 'https://fcm.googleapis.com/ok'],
  );
  assert.deepEqual(errors, [['Push failed:', 500]]);
});

test('web push keys: made once and kept in the database, unless the environment gives them', () => {
  const db = openDatabase(':memory:');
  const config = { vapidSubject: 'mailto:me@example.com', vapidPublicKey: '', vapidPrivateKey: '' };
  // Each call builds the push service again, as a restarted server does.
  const setupWebPush = (vapid: VapidConfig) => {
    const push = buildTestWiring(db, { config: vapid }).services.pushService;
    return { keys: push.getVapidKeys(), publicKey: push.getVapidPublicKey() };
  };
  // The keys saved in the database.
  const savedKeys = () => {
    const json = buildTestWiring(db).stores.settings.vapid.getVapidKeys();
    assert.ok(json, 'the keys are saved');
    return JSON.parse(json);
  };
  const first = setupWebPush(config);
  assert.ok(first.publicKey.length > 40);
  assert.deepEqual(first.keys, { subject: 'mailto:me@example.com', ...savedKeys() });
  assert.equal(setupWebPush(config).publicKey, first.publicKey, 'the saved keys are reused');
  assert.equal(savedKeys().publicKey, first.publicKey);

  const fromEnv = setupWebPush({
    ...config,
    vapidPublicKey: first.publicKey,
    vapidPrivateKey: 'x'.repeat(43),
  });
  assert.equal(fromEnv.publicKey, first.publicKey);
});

test('web push keys: bad keys are refused when checked at start, good ones pass', () => {
  assert.throws(() => checkVapidKeys(KEYS), /Vapid/i);
  checkVapidKeys({ subject: 'mailto:me@example.com', ...generateVapidKeys() });
});

test('push endpoints: only https on a known push service, nothing extra in the address', () => {
  assert.equal(isPushEndpoint('https://web.push.apple.com/QabcDEF'), true);
  assert.equal(isPushEndpoint('https://api.push.apple.com/x'), true);
  assert.equal(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x'), true);
  assert.equal(isPushEndpoint('https://db5p.notify.windows.com/w/?token=x'), true);
  assert.equal(isPushEndpoint('http://fcm.googleapis.com/fcm/send/abc'), false);
  assert.equal(isPushEndpoint('https://user:pw@fcm.googleapis.com/fcm/send/abc'), false);
  assert.equal(isPushEndpoint('https://fcm.googleapis.com.evil.example/x'), false);
  assert.equal(isPushEndpoint('https://evilpush.apple.com.example/x'), false);
  assert.equal(isPushEndpoint(undefined), false);
});

test('alert and push routes: inbox, mark read, check now, key, subscribe, test notification, unsubscribe', async () => {
  const db = openDatabase(':memory:');
  const pushClient = fakePush();
  const config = { appPasscode: 'correct-horse-battery', encryptionKey: Buffer.alloc(32), plaidEnv: 'sandbox' };
  const wiring = buildTestWiring(db, { push: pushClient, config });
  const { stores, services } = wiring;
  stores.alerts.insertAlert({ key: 'a', kind: 'large', title: 'Big', body: 'B', data: '{"x":1}', url: null });
  const app = createApp({ ...wiring, getConfig: () => config });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as { port: number };
  // Each test reads the answer as the shape it expects.
  type Answer = {
    unread?: number;
    alerts?: { key: string; data: unknown; read: boolean; url: string | null }[];
    publicKey?: string;
  };
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: Answer }> => {
    const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Passcode ${config.appPasscode}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json()) as Answer };
  };
  try {
    const inbox = await call('GET', '/alerts?limit=x');
    assert.equal(inbox.status, 200);
    assert.equal(inbox.body.unread, 1);
    assert.deepEqual(
      inbox.body.alerts?.map(({ key, data, read, url }) => ({ key, data, read, url })),
      [{ key: 'a', data: { x: 1 }, read: false, url: null }],
    );
    assert.deepEqual((await call('POST', '/alerts/read')).body, { ok: true });
    assert.equal((await call('GET', '/alerts')).body.unread, 0);
    assert.deepEqual((await call('POST', '/alerts/check')).body, { created: 0 });

    const key = await call('GET', '/push/key');
    assert.equal(key.body.publicKey, services.pushService.getVapidPublicKey());
    assert.ok(key.body.publicKey.length > 40);

    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
    const subscription = { endpoint, keys: { p256dh: 'p', auth: 'a' } };
    assert.deepEqual((await call('POST', '/push/subscribe', { subscription })).body, { subscribed: true });
    assert.deepEqual((await call('POST', '/push/test')).body, { sent: 1 });
    assert.deepEqual(pushClient.sent, [
      [
        { endpoint, expirationTime: null, keys: { p256dh: 'p', auth: 'a' } },
        JSON.stringify({ title: 'Notifications are on', body: "You'll hear from Budget here.", url: '#/insights' }),
        services.pushService.getVapidKeys(),
      ],
    ]);
    assert.equal((await call('POST', '/push/unsubscribe', { endpoint: { endpoint } })).status, 400);
    assert.deepEqual((await call('POST', '/push/unsubscribe', { endpoint })).body, { subscribed: false });
    assert.deepEqual(stores.pushSubscriptions.getPushSubscriptions(), []);
    assert.deepEqual((await call('POST', '/push/test')).body, { sent: 0 });
  } finally {
    server.close();
  }
});
