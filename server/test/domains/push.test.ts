import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebPushError } from 'web-push';
import type { PushSubscription } from 'web-push';
import { openDatabase, createData, dataFor } from '../../src/db/index.ts';
import {
  createPushClient,
  checkVapidKeys,
  generateVapidKeys,
  type PushLibrary,
} from '../../src/clients/web-push/push-client.ts';
import { setupWebPush, isPushEndpoint } from '../../src/domains/alerts/push.ts';
import { createNotifier } from '../../src/domains/alerts/alerts.ts';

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

test('push client with the notifier: a gone subscription is forgotten, others still get it', async () => {
  const db = openDatabase(':memory:');
  const { pushSubscriptions } = createData(db);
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
    const result = await createNotifier(dataFor(db), createPushClient(library), KEYS).send([
      { kind: 'test', title: 'T', body: 'B' },
    ]);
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
  const first = setupWebPush(dataFor(db), config);
  assert.ok(first.publicKey.length > 40);
  assert.deepEqual(first.keys, {
    subject: 'mailto:me@example.com',
    ...JSON.parse(createData(db).settings.vapid.getVapidKeys()),
  });
  assert.equal(setupWebPush(dataFor(db), config).publicKey, first.publicKey, 'the saved keys are reused');
  assert.equal(JSON.parse(createData(db).settings.vapid.getVapidKeys()).publicKey, first.publicKey);

  const fromEnv = setupWebPush(dataFor(db), {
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
