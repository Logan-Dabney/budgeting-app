import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildStores } from '../wiring.ts';
import type { AlertReader } from '../../src/db/types/alert.ts';
import type { NetWorthSnapshotRow } from '../../src/db/types/net-worth-snapshot.ts';

function setup() {
  const db = openDatabase(':memory:');
  const stores = buildStores(db);
  const count = (sql: string) => db.prepare(sql).get()?.n as number;
  return {
    db,
    alerts: stores.alerts,
    pushSubscriptions: stores.pushSubscriptions,
    snapshots: stores.netWorthSnapshots,
    count,
  };
}

test('alerts: added once per key, listed newest first, unread until marked read', () => {
  const { alerts, count } = setup();
  const everything: AlertReader = { personId: 1, hiddenKinds: [] };
  const member: AlertReader = { personId: 1, hiddenKinds: ['backup', 'setup'] };
  assert.equal(alerts.hasAlertWithKey('budget:food'), false);
  const first = alerts.insertAlert({
    key: 'budget:food',
    kind: 'budget',
    title: 'Food at 90%',
    body: 'Body',
    data: '{"x":1}',
    url: '#/budget',
  });
  assert.equal(Number(first.changes), 1);
  const again = alerts.insertAlert({
    key: 'budget:food',
    kind: 'budget',
    title: 'Changed title',
    body: 'Other',
    data: null,
    url: null,
  });
  assert.equal(Number(again.changes), 0, 'the same key is not raised twice');
  const second = alerts.insertAlert({
    key: 'large:t1',
    kind: 'large',
    title: 'Big charge',
    body: 'Body 2',
    data: null,
    url: null,
  });
  assert.equal(Number(second.lastInsertRowid), Number(first.lastInsertRowid) + 1);
  assert.equal(alerts.hasAlertWithKey('budget:food'), true);
  assert.equal(count('SELECT COUNT(*) AS n FROM alerts'), 2);

  const list = alerts.getAlertsNewestFirst(everything, 10);
  assert.deepEqual(
    list.map((a) => [a.id, a.key, a.title, a.data, a.url, a.read]),
    [
      [Number(second.lastInsertRowid), 'large:t1', 'Big charge', null, null, 0],
      [Number(first.lastInsertRowid), 'budget:food', 'Food at 90%', '{"x":1}', '#/budget', 0],
    ],
  );
  assert.deepEqual(
    alerts.getAlertsNewestFirst(everything, 1).map((a) => a.key),
    ['large:t1'],
  );

  assert.equal(alerts.getUnreadAlertCount(everything), 2);
  alerts.markAllAlertsRead(everything);
  assert.equal(alerts.getUnreadAlertCount(everything), 0);
  alerts.insertAlert({
    key: 'price:netflix',
    kind: 'price',
    title: 'Netflix went up',
    body: 'Body',
    data: null,
    url: null,
  });
  assert.equal(alerts.getUnreadAlertCount(everything), 1, 'a new alert is unread');

  // The kinds left out are neither listed nor counted, and stay unread.
  alerts.insertAlert({ key: 'backup:1', kind: 'backup', title: 'No backup', body: 'Body', data: null, url: null });
  assert.equal(alerts.getUnreadAlertCount(member), 1);
  assert.equal(alerts.getAlertsNewestFirst(member, 1)[0].key, 'price:netflix');
  alerts.markAllAlertsRead(member);
  assert.equal(alerts.getUnreadAlertCount(member), 0);
  assert.equal(alerts.getUnreadAlertCount(everything), 1);

  alerts.deleteAllAlerts();
  assert.equal(count('SELECT COUNT(*) AS n FROM alerts'), 0);
});

test('push subscriptions: saved, replaced by endpoint, removed', () => {
  const { db, pushSubscriptions } = setup();
  pushSubscriptions.upsertPushSubscription({
    endpoint: 'https://push.example/a',
    person_id: 1,
    subscription: '{"v":1}',
  });
  pushSubscriptions.upsertPushSubscription({
    endpoint: 'https://push.example/b',
    person_id: 1,
    subscription: '{"v":2}',
  });
  pushSubscriptions.upsertPushSubscription({
    endpoint: 'https://push.example/a',
    person_id: 1,
    subscription: '{"v":3}',
  });
  assert.deepEqual(
    pushSubscriptions
      .getPushSubscriptions()
      .map((s) => [s.endpoint, s.subscription])
      .sort(),
    [
      ['https://push.example/a', '{"v":3}'],
      ['https://push.example/b', '{"v":2}'],
    ],
  );
  // A phone belongs to whoever turned notifications on last, and only they can turn it off.
  db.exec("INSERT INTO people (id, name, role, passcode_hash) VALUES (2, 'Sam', 'member', 'h')");
  pushSubscriptions.upsertPushSubscription({ endpoint: 'https://push.example/a', person_id: 2, subscription: '{}' });
  pushSubscriptions.deletePushSubscriptionOf(1, 'https://push.example/a');
  pushSubscriptions.deletePushSubscriptionOf(1, 'https://push.example/b');
  assert.deepEqual(
    pushSubscriptions.getPushSubscriptions().map((s) => [s.endpoint, s.person_id]),
    [['https://push.example/a', 2]],
  );
  pushSubscriptions.deletePushSubscriptionOf(2, 'https://push.example/a');
  pushSubscriptions.upsertPushSubscription({ endpoint: 'https://push.example/a', person_id: 1, subscription: '{}' });
  pushSubscriptions.upsertPushSubscription({ endpoint: 'https://push.example/b', person_id: 1, subscription: '{}' });
  pushSubscriptions.deletePushSubscription('https://push.example/a');
  pushSubscriptions.deletePushSubscription('https://push.example/missing');
  assert.deepEqual(
    pushSubscriptions.getPushSubscriptions().map((s) => s.endpoint),
    ['https://push.example/b'],
  );
});

test('history: a day is recorded once and replaced, read from a day on, all cleared', () => {
  const { db, snapshots, count } = setup();
  const day = (date: string, net_worth: number): NetWorthSnapshotRow => ({
    date,
    cash: 100,
    investments: 200,
    other_assets: 300,
    liabilities: 50,
    net_worth,
  });
  assert.equal(snapshots.hasNetWorthSnapshotOn('2026-12-01'), false);
  snapshots.upsertNetWorthSnapshot(day('2026-12-02', 550));
  snapshots.upsertNetWorthSnapshot(day('2026-12-01', 500));
  snapshots.upsertNetWorthSnapshot({ ...day('2026-12-02', 600), cash: 150 });
  assert.equal(snapshots.hasNetWorthSnapshotOn('2026-12-01'), true);
  assert.equal(count('SELECT COUNT(*) AS n FROM net_worth_snapshots'), 2);
  assert.deepEqual(
    snapshots.getNetWorthSnapshotsFrom('2026-12-01').map((s) => ({ ...s })),
    [day('2026-12-01', 500), { ...day('2026-12-02', 600), cash: 150 }],
  );
  assert.deepEqual(
    snapshots.getNetWorthSnapshotsFrom('2026-12-02').map((s) => s.date),
    ['2026-12-02'],
  );

  snapshots.upsertNetWorthSnapshot(day('2026-11-30', 25));
  assert.deepEqual(
    { ...db.prepare("SELECT * FROM net_worth_snapshots WHERE date = '2026-11-30'").get() },
    day('2026-11-30', 25),
  );
  assert.equal(count('SELECT COUNT(*) AS n FROM net_worth_snapshots'), 3);
  snapshots.deleteAllNetWorthSnapshots();
  assert.equal(count('SELECT COUNT(*) AS n FROM net_worth_snapshots'), 0);
});

test('alerts: every column given to insertAlert is stored', () => {
  const { db, alerts } = setup();
  alerts.insertAlert({ key: 'k1', kind: 'large', title: 'T', body: 'B', data: '{"a":2}', url: '#/x' });
  assert.deepEqual(
    { ...db.prepare("SELECT key, kind, title, body, data, url, read FROM alerts WHERE key = 'k1'").get() },
    { key: 'k1', kind: 'large', title: 'T', body: 'B', data: '{"a":2}', url: '#/x', read: 0 },
  );
});
