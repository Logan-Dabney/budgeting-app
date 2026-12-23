import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPaySchedule, getPaydayAfter, getPaydaysBetween } from '../../src/domains/planning/pay-schedule.ts';
import { addDays, isWeekend, lastDayOfMonth, shiftMonth } from '../../src/utils/dates.ts';

const MONTHS = Array.from({ length: 24 }, (_, i) => shiftMonth('2026-12', i - 18));
const friday = (date: string): string => (isWeekend(date) ? friday(addDays(date, -1)) : date);
const every = (step: number) => Array.from({ length: 700 / step }, (_, i) => addDays('2025-06-06', i * step));

// Every payday of a year and a half, the way each employer pays it.
const PATTERNS: Record<string, string[]> = {
  weekly: every(7),
  'every 2 weeks': every(14),
  'the 1st and 15th': MONTHS.flatMap((m) => [`${m}-01`, `${m}-15`]),
  'the 1st and 15th, Friday before a weekend': MONTHS.flatMap((m) => [friday(`${m}-01`), friday(`${m}-15`)]),
  'the 15th and the last day': MONTHS.flatMap((m) => [`${m}-15`, lastDayOfMonth(m)]),
  'the 15th and the last day, Friday before a weekend': MONTHS.flatMap((m) => [
    friday(`${m}-15`),
    friday(lastDayOfMonth(m)),
  ]),
  'the 1st': MONTHS.map((m) => `${m}-01`),
  'the 1st, Friday before a weekend': MONTHS.map((m) => friday(`${m}-01`)),
  'the last day': MONTHS.map((m) => lastDayOfMonth(m)),
  'the last day, Friday before a weekend': MONTHS.map((m) => friday(lastDayOfMonth(m))),
};

const deposits = (dates: string[], amount: (i: number) => number = () => 2600) =>
  dates.map((date, i) => ({ date, amount: amount(i) }));

for (const [name, days] of Object.entries(PATTERNS)) {
  test(`paydays on ${name} are found, whatever day it is, from the fourth deposit on`, () => {
    days.sort();
    let late = 0;
    let checked = 0;
    for (let i = 3; i < days.length - 1; i++) {
      const found = findPaySchedule(deposits(days.slice(0, i + 1)));
      assert.ok(found, `nothing found after ${days[i]}`);
      const next = getPaydayAfter(found.schedule, days[i]);
      assert.ok(next >= days[i + 1], `after ${days[i]}: ${next}, before the real ${days[i + 1]}`);
      checked++;
      if (next !== days[i + 1]) late++;
    }
    // Weekend rules can't be known until a weekend payday has been seen: then the later date is used.
    assert.ok(late <= checked * 0.2, `${late} of ${checked} came out late`);
  });
}

test('months ahead, the last day stays the last day and no payday is skipped', () => {
  const found = findPaySchedule(deposits(PATTERNS['the 15th and the last day'].filter((d) => d <= '2026-12-31')));
  assert.ok(found);
  assert.deepEqual(getPaydaysBetween(found.schedule, '2027-02-01', '2027-04-30'), [
    '2027-02-15',
    '2027-02-28',
    '2027-03-15',
    '2027-03-31',
    '2027-04-15',
    '2027-04-30',
  ]);
});

test('a payday moved to Friday is listed on Friday, also across a month end', () => {
  const found = findPaySchedule(
    deposits(PATTERNS['the 1st, Friday before a weekend'].filter((d) => d <= '2026-12-31')),
  );
  assert.ok(found);
  // Aug 1 2027 is a Sunday.
  assert.deepEqual(getPaydaysBetween(found.schedule, '2027-07-20', '2027-07-31'), ['2027-07-30']);
});

test('a raise, a bonus or hours that vary keep the payday, and only a smaller amount counts at once', () => {
  const days = every(14).slice(0, 20);
  const amount = (f: (i: number) => number) => findPaySchedule(deposits(days, f))?.amount;
  assert.equal(
    amount((i) => (i === 19 ? 2990 : 2600)),
    2600,
  );
  assert.equal(
    amount((i) => (i >= 18 ? 2990 : 2600)),
    2990,
  );
  assert.equal(
    amount((i) => (i === 17 ? 5200 : 2600)),
    2600,
  );
  assert.equal(
    amount((i) => (i === 19 ? 1300 : 2600)),
    1300,
  );
  assert.equal(
    amount((i) => (i % 2 ? 2300 : 2000)),
    2000,
    'two amounts in turn',
  );
  const varied = findPaySchedule(deposits(days, (i) => 2600 * (1 + [0, 0.15, -0.15, 0.1, -0.12, 0.05][i % 6])));
  assert.equal(varied?.variable, true);
});

test('one late, missed or extra deposit does not move the paydays', () => {
  const days = every(14).slice(0, 12);
  const next = (dates: string[]) => {
    const found = findPaySchedule(deposits(dates));
    return found && getPaydayAfter(found.schedule, dates[dates.length - 1]);
  };
  const right = addDays(days[11], 14);
  assert.equal(next(days.map((d, i) => (i === 8 ? addDays(d, 3) : d))), right, 'a late one');
  assert.equal(next(days.filter((_, i) => i !== 8)), right, 'a missed one');
  assert.equal(next([...days, addDays(days[8], 5)].sort()), right, 'an extra one');
});

test('too few deposits, dates with no pattern and unlike amounts are not pay', () => {
  assert.equal(findPaySchedule(deposits(every(14).slice(0, 3))), null);
  const scattered = ['2026-06-02', '2026-06-20', '2026-07-01', '2026-07-28', '2026-08-30', '2026-09-09', '2026-10-13'];
  assert.equal(findPaySchedule(deposits(scattered)), null);
  assert.equal(findPaySchedule(deposits(every(14).slice(0, 12), (i) => [40, 900, 210, 3000][i % 4])), null);
});

test('deposits on random days are almost never taken for pay', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let found = 0;
  for (let n = 0; n < 300; n++) {
    const dates: string[] = [];
    for (let d = '2026-01-01'; d < '2026-12-01'; d = addDays(d, 3 + Math.floor(random() * 25))) dates.push(d);
    if (findPaySchedule(deposits(dates))) found++;
  }
  assert.ok(found <= 3, `${found} of 300`);
});
