import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAutoSync } from '../../src/jobs/scheduler.ts';

const HOUR = 60 * 60 * 1000;

test('auto-sync runs every so many hours, and follows a change to them', async () => {
  let t = 0;
  let hours = 6;
  let synced = 0;
  const tick = createAutoSync({ getHours: () => hours, sync: async () => synced++, now: () => t });
  const at = async (h: number) => {
    t = h * HOUR;
    await tick();
    return synced;
  };
  assert.equal(await at(5.9), 0);
  assert.equal(await at(6), 1);
  assert.equal(await at(6.1), 1);
  assert.equal(await at(12), 2);
  hours = 1;
  assert.equal(await at(12.9), 2);
  assert.equal(await at(13), 3);
  hours = 0;
  assert.equal(await at(40), 3);
  hours = 2;
  assert.equal(await at(41), 3, 'turned back on, it waits the full time');
  assert.equal(await at(42), 4);
});

test('a failed sync is tried again after the usual wait, not every minute', async () => {
  let t = 0;
  let tries = 0;
  const tick = createAutoSync({
    getHours: () => 1,
    sync: async () => {
      tries++;
      throw new Error('offline');
    },
    now: () => t,
  });
  t = HOUR;
  await assert.rejects(tick());
  await tick();
  assert.equal(tries, 1);
});
