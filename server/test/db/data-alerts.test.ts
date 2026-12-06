import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, createData } from '../../src/db/index.ts';
import type { SnapshotRow } from '../../src/db/data/history.ts';

function setup() {
  const db = openDatabase(':memory:');
  const data = createData(db);
  const count = (sql: string) => db.prepare(sql).get().n as number;
  return { db, alerts: data.alerts, history: data.history, count };
}

test('alerts: added once per key, listed newest first, unread until marked read', () => {
  const { alerts, count } = setup();
  assert.equal(alerts.raise.exists('budget:food'), false);
  const first = alerts.raise.add('budget:food', 'budget', 'Food at 90%', 'Body', '{"x":1}', '#/budget');
  assert.equal(Number(first.changes), 1);
  const again = alerts.raise.add('budget:food', 'budget', 'Changed title', 'Other', null, null);
  assert.equal(Number(again.changes), 0, 'the same key is not raised twice');
  const second = alerts.raise.add('large:t1', 'large', 'Big charge', 'Body 2', null, null);
  assert.equal(Number(second.lastInsertRowid), Number(first.lastInsertRowid) + 1);
  assert.equal(alerts.raise.exists('budget:food'), true);
  assert.equal(count('SELECT COUNT(*) AS n FROM alerts'), 2);

  const list = alerts.inbox.latest(10);
  assert.deepEqual(
    list.map((a) => [a.id, a.key, a.title, a.data, a.url, a.read]),
    [
      [Number(second.lastInsertRowid), 'large:t1', 'Big charge', null, null, 0],
      [Number(first.lastInsertRowid), 'budget:food', 'Food at 90%', '{"x":1}', '#/budget', 0],
    ],
  );
  assert.deepEqual(
    alerts.inbox.latest(1).map((a) => a.key),
    ['large:t1'],
  );

  assert.equal(alerts.inbox.unreadCount(), 2);
  alerts.inbox.markAllRead();
  assert.equal(alerts.inbox.unreadCount(), 0);
  alerts.raise.add('price:netflix', 'price', 'Netflix went up', 'Body', null, null);
  assert.equal(alerts.inbox.unreadCount(), 1, 'a new alert is unread');

  alerts.demo.clear();
  assert.equal(count('SELECT COUNT(*) AS n FROM alerts'), 0);
});

test('push subscriptions: saved, replaced by endpoint, removed', () => {
  const { alerts } = setup();
  alerts.push.save('https://push.example/a', '{"v":1}');
  alerts.push.save('https://push.example/b', '{"v":2}');
  alerts.push.save('https://push.example/a', '{"v":3}');
  assert.deepEqual(
    alerts.push
      .all()
      .map((s) => [s.endpoint, s.subscription])
      .sort(),
    [
      ['https://push.example/a', '{"v":3}'],
      ['https://push.example/b', '{"v":2}'],
    ],
  );
  alerts.push.remove('https://push.example/a');
  alerts.push.remove('https://push.example/missing');
  assert.deepEqual(
    alerts.push.all().map((s) => s.endpoint),
    ['https://push.example/b'],
  );
});

test('history: a day is recorded once and replaced, read from a day on, demo days', () => {
  const { db, history, count } = setup();
  const day = (date: string, net_worth: number): SnapshotRow => ({
    date,
    cash: 100,
    investments: 200,
    other_assets: 300,
    liabilities: 50,
    net_worth,
  });
  assert.equal(history.netWorth.has('2026-12-01'), false);
  history.netWorth.record(day('2026-12-02', 550));
  history.netWorth.record(day('2026-12-01', 500));
  history.netWorth.record({ ...day('2026-12-02', 600), cash: 150 });
  assert.equal(history.netWorth.has('2026-12-01'), true);
  assert.equal(count('SELECT COUNT(*) AS n FROM net_worth_snapshots'), 2);
  assert.deepEqual(
    history.netWorth.since('2026-12-01').map((s) => ({ ...s })),
    [day('2026-12-01', 500), { ...day('2026-12-02', 600), cash: 150 }],
  );
  assert.deepEqual(
    history.netWorth.since('2026-12-02').map((s) => s.date),
    ['2026-12-02'],
  );

  history.demo.insert('2026-11-30', 10, 20, 5, 25);
  history.demo.insert('2026-12-01', 11, 21, 6, 26);
  assert.deepEqual(
    { ...db.prepare("SELECT * FROM net_worth_snapshots WHERE date = '2026-12-01'").get() },
    { date: '2026-12-01', cash: 11, investments: 21, other_assets: 0, liabilities: 6, net_worth: 26 },
  );
  assert.equal(count('SELECT COUNT(*) AS n FROM net_worth_snapshots'), 3);
  history.demo.clear();
  assert.equal(count('SELECT COUNT(*) AS n FROM net_worth_snapshots'), 0);
});
