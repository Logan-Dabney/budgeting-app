import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildTestWiring } from '../wiring.ts';
import type { NewAlert } from '../../src/db/types/alert.ts';

const alert: NewAlert = { key: 'k1', kind: 'budget', title: 'T', body: 'B', data: null, url: null };

test('transaction runner: when fn throws, every write it made to any store is undone', () => {
  const db = openDatabase(':memory:');
  const { transactionRunner, alerts, pushSubscriptions } = buildTestWiring(db).stores;
  assert.throws(
    () =>
      transactionRunner.runInTransaction(() => {
        alerts.insertAlert(alert);
        pushSubscriptions.upsertPushSubscription({
          endpoint: 'https://fcm.googleapis.com/a',
          person_id: 1,
          subscription: '{}',
        });
        throw new Error('stop');
      }),
    /stop/,
  );
  assert.equal(alerts.hasAlertWithKey('k1'), false);
  assert.deepEqual(pushSubscriptions.getPushSubscriptions(), []);
  assert.equal(db.isTransaction, false);
});

test('transaction runner: when fn returns, its writes are kept and its result comes back', () => {
  const db = openDatabase(':memory:');
  const { transactionRunner, alerts, pushSubscriptions } = buildTestWiring(db).stores;
  const result = transactionRunner.runInTransaction(() => {
    alerts.insertAlert(alert);
    pushSubscriptions.upsertPushSubscription({
      endpoint: 'https://fcm.googleapis.com/a',
      person_id: 1,
      subscription: '{}',
    });
    return 'done';
  });
  assert.equal(result, 'done');
  assert.equal(alerts.hasAlertWithKey('k1'), true);
  assert.equal(pushSubscriptions.getPushSubscriptions().length, 1);
});
