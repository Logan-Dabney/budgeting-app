import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDateInOrder,
  approxMonthsUntil,
  dateShapedOrNull,
  isSqliteTime,
  monthName,
  serverLocalToday,
  shortDateWithYear,
  utcToday,
  waitText,
} from '../../src/utils/dates.ts';

test('monthName: the full English name of a YYYY-MM month', () => {
  assert.equal(monthName('2026-01'), 'January');
  assert.equal(monthName('2026-12'), 'December');
  assert.equal(monthName('2024-02'), 'February');
});

test('shortDateWithYear: Mon D, YYYY in UTC, whatever the server time zone', () => {
  assert.equal(shortDateWithYear('2026-12-05'), 'Dec 5, 2026');
  assert.equal(shortDateWithYear('2027-01-01'), 'Jan 1, 2027');
  assert.equal(shortDateWithYear('2024-02-29'), 'Feb 29, 2024');
  assert.equal(shortDateWithYear('not a date'), 'Invalid Date');
});

test('approxMonthsUntil: days over the average month, rounded, at least 1, null without a date', () => {
  assert.equal(approxMonthsUntil('2026-01-01', '2027-01-01'), 12);
  assert.equal(approxMonthsUntil('2026-01-01', '2056-01-01'), 360);
  assert.equal(approxMonthsUntil('2026-01-01', '2026-01-17'), 1); // half a month rounds up
  assert.equal(approxMonthsUntil('2026-01-01', '2026-01-05'), 1); // under half: still 1
  assert.equal(approxMonthsUntil('2026-06-01', '2026-01-01'), 1); // already past: 1
  assert.equal(approxMonthsUntil('2026-01-01', null), null);
  assert.equal(approxMonthsUntil('2026-01-01', ''), null);
});

test('serverLocalToday: the date on the server clock, in its own time zone', () => {
  const now = new Date(2026, 11, 8, 23, 30); // 11:30 pm on Dec 8, server time
  assert.equal(serverLocalToday(now), '2026-12-08');
  assert.equal(serverLocalToday(new Date(2027, 0, 1, 0, 0)), '2027-01-01');
  assert.match(serverLocalToday(), /^\d{4}-\d{2}-\d{2}$/);
});

test('utcToday: the date in UTC', () => {
  assert.equal(utcToday(new Date('2026-12-09T05:30:00Z')), '2026-12-09');
  assert.equal(utcToday(new Date('2026-12-08T23:30:00-07:00')), '2026-12-09'); // already tomorrow in UTC
  assert.match(utcToday(), /^\d{4}-\d{2}-\d{2}$/);
});

test('dateShapedOrNull: a YYYY-MM-DD shaped string as it is, anything else null', () => {
  assert.equal(dateShapedOrNull('2026-12-08'), '2026-12-08');
  assert.equal(dateShapedOrNull('2026-02-30'), '2026-02-30'); // only the shape is checked
  assert.equal(dateShapedOrNull(' 2026-12-08'), null);
  assert.equal(dateShapedOrNull('2026-12-08T00:00'), null);
  assert.equal(dateShapedOrNull('2026-12'), null);
  assert.equal(dateShapedOrNull(20261208), null);
  assert.equal(dateShapedOrNull(null), null);
  assert.equal(dateShapedOrNull(undefined), null);
});

test('parseDateInOrder reads dates in the order the file writes them', () => {
  assert.equal(parseDateInOrder('2026-01-31', 'ymd'), '2026-01-31');
  assert.equal(parseDateInOrder('2026-01-31T10:00:00', 'ymd'), '2026-01-31');
  assert.equal(parseDateInOrder('1/31/2026', 'mdy'), '2026-01-31');
  assert.equal(parseDateInOrder('01/31/26', 'mdy'), '2026-01-31');
  assert.equal(parseDateInOrder('12/31/99', 'mdy'), '1999-12-31');
  assert.equal(parseDateInOrder('31.01.2026', 'dmy'), '2026-01-31');
  assert.equal(parseDateInOrder('1/31/2026 10:00 AM', 'mdy'), '2026-01-31');
  // Not a real day, the wrong order, or not a date at all.
  assert.equal(parseDateInOrder('2/30/2026', 'mdy'), null);
  assert.equal(parseDateInOrder('31/1/2026', 'mdy'), null);
  assert.equal(parseDateInOrder('Jan 5', 'mdy'), null);
  assert.equal(parseDateInOrder('', 'ymd'), null);
});

test('isSqliteTime takes only the way SQLite writes CURRENT_TIMESTAMP', () => {
  assert.equal(isSqliteTime('2026-12-16 03:14:38'), true);
  for (const bad of ['2026-12-16', '2026-12-16T03:14:38Z', 'garbage', 20261216, null]) {
    assert.equal(isSqliteTime(bad), false, String(bad));
  }
});

test('waitText rounds a wait up to minutes, then hours', () => {
  assert.equal(waitText(1), '1 minute');
  assert.equal(waitText(60), '1 minute');
  assert.equal(waitText(61), '2 minutes');
  assert.equal(waitText(3600), '1 hour');
  assert.equal(waitText(3601), '2 hours');
});
