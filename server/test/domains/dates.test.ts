import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/app.ts';
import { DateService } from '../../src/domains/dates/date-service.ts';
import { HttpError } from '../../src/utils/http-errors.ts';
import { openDatabase } from '../../src/db/index.ts';
import { buildTestWiring } from '../wiring.ts';

const at = (iso: string, timeZone: string | undefined = 'America/Denver') =>
  new DateService({ getConfiguredTimeZone: () => timeZone, now: () => new Date(iso) });

test('today and this month are in the time zone, on both sides of its midnight', () => {
  // Denver is 7 hours behind UTC in December: the UTC day is already the 1st in both.
  assert.equal(at('2027-01-01T06:59:59Z').getToday(), '2026-12-31');
  assert.equal(at('2027-01-01T06:59:59Z').getCurrentMonth(), '2026-12');
  assert.equal(at('2027-01-01T07:00:00Z').getToday(), '2027-01-01');
  assert.equal(at('2027-01-01T07:00:00Z').getCurrentMonth(), '2027-01');
});

test('the day turns at local midnight on both sides of a clock change', () => {
  // Clocks go forward on 2027-03-14: midnight is 07:00 UTC before it and 06:00 UTC after.
  assert.equal(at('2027-03-14T06:59:59Z').getToday(), '2027-03-13');
  assert.equal(at('2027-03-14T07:00:00Z').getToday(), '2027-03-14');
  assert.equal(at('2027-03-15T05:59:59Z').getToday(), '2027-03-14');
  assert.equal(at('2027-03-15T06:00:00Z').getToday(), '2027-03-15');
  // 2 AM is skipped.
  assert.equal(at('2027-03-14T08:59:00Z').getLocalParts().hour, 1);
  assert.equal(at('2027-03-14T09:00:00Z').getLocalParts().hour, 3);
  // Back on 2026-11-01: 1 AM comes twice, on the same day.
  assert.deepEqual(at('2026-11-01T07:30:00Z').getLocalParts(), {
    date: '2026-11-01',
    hour: 1,
    minute: 30,
    weekday: 'Sun',
  });
  assert.deepEqual(at('2026-11-01T08:30:00Z').getLocalParts(), at('2026-11-01T07:30:00Z').getLocalParts());
});

test('getLocalParts: another moment than now', () => {
  assert.deepEqual(at('2026-12-22T12:00:00Z').getLocalParts(new Date('2026-12-05T03:05:00Z')), {
    date: '2026-12-04',
    hour: 20,
    minute: 5,
    weekday: 'Fri',
  });
});

test('the time zone is asked for each time, and is America/Denver when not set', () => {
  let timeZone = '';
  const dates = new DateService({ getConfiguredTimeZone: () => timeZone, now: () => new Date('2026-12-21T12:00:00Z') });
  assert.equal(dates.getTimeZone(), 'America/Denver');
  assert.equal(dates.getToday(), '2026-12-21');
  timeZone = 'Pacific/Kiritimati'; // UTC+14
  assert.equal(dates.getTimeZone(), 'Pacific/Kiritimati');
  assert.equal(dates.getToday(), '2026-12-22');
});

test('parseMonthParam: the month asked for, this month without one, 400 for anything else', () => {
  const dates = at('2027-01-01T06:00:00Z');
  assert.equal(dates.parseMonthParam('2026-03'), '2026-03');
  assert.equal(dates.parseMonthParam(undefined), '2026-12');
  assert.equal(dates.parseMonthParam(''), '2026-12');
  for (const bad of ['March', '2026-3', '2026-13', '2026-00', ['2026-03', '2026-04']])
    assert.throws(
      () => dates.parseMonthParam(bad),
      (err) => err instanceof HttpError && err.status === 400,
    );
});

test('the monthly report plans from today in the time zone, not in UTC; an impossible month is a 400', async (t) => {
  // The evening of Dec 31 in Denver, already January in UTC.
  const db = openDatabase(':memory:');
  const config = { appPasscode: 'test-pass', timezone: 'America/Denver' };
  const wiring = buildTestWiring(db, { config, now: () => new Date('2027-01-01T03:00:00Z') });
  const { services } = wiring;
  const days: string[] = [];
  const suggest = services.allocationService.suggestAllocations.bind(services.allocationService);
  services.allocationService.suggestAllocations = (month, options) => {
    days.push(options.today);
    return suggest(month, options);
  };
  const server = createApp({ ...wiring, getConfig: () => config }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const get = (path: string) =>
    fetch(`http://127.0.0.1:${port}/api${path}`, { headers: { Authorization: 'Passcode test-pass' } });
  assert.equal((await get('/reports/2026-11')).status, 200);
  assert.deepEqual(days, ['2026-12-31']);
  for (const path of ['/reports/2026-13', '/summary?month=2026-13', '/months/2026-00/suggestions'])
    assert.equal((await get(path)).status, 400, path);
});
