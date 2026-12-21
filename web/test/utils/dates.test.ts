import { describe, test, expect, beforeEach, vi } from 'vitest';

// dates.ts reads the saved time zone from localStorage; start each test clean.
let mod: typeof import('../../src/utils/dates.ts');
let fmtMod: typeof import('../../src/utils/format.ts');
beforeEach(async () => {
  localStorage.clear();
  vi.resetModules();
  mod = await import('../../src/utils/dates.ts');
  fmtMod = await import('../../src/utils/format.ts');
});

describe('dates and months', () => {
  test("this month follows the server's time zone", () => {
    // 06:30 UTC on Dec 1 is still Nov 30 in Denver.
    const now = new Date('2026-12-01T06:30:00Z');
    mod.setServerTimeZone('America/Denver');
    expect(mod.localToday(now)).toBe('2026-11-30');
    expect(mod.thisMonth(now)).toBe('2026-11');
    mod.setServerTimeZone('Asia/Tokyo');
    expect(mod.thisMonth(now)).toBe('2026-12');
    // An unknown zone is ignored.
    mod.setServerTimeZone('Not/AZone');
    expect(localStorage.getItem('budget.timezone')).toBe('Asia/Tokyo');
  });

  test('shiftMonth crosses years', () => {
    expect(mod.shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(mod.shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(mod.shiftMonth('2026-05', -12)).toBe('2025-05');
  });

  test('shiftDay crosses months and years', () => {
    expect(mod.shiftDay('2026-12-04', -1)).toBe('2026-12-03');
    expect(mod.shiftDay('2026-03-01', -1)).toBe('2026-02-28');
    expect(mod.shiftDay('2026-12-31', 1)).toBe('2027-01-01');
  });

  test('labels', () => {
    expect(mod.monthLabel('2026-02')).toBe('February 2026');
    expect(mod.monthName('2026-10')).toBe('October');
    expect(mod.dayLabel('2026-12-05')).toBe('Sat, Dec 5');
    expect(mod.dayLabel('2026-12-05', { withYear: true })).toBe('Sat, Dec 5, 2026');
    expect(fmtMod.fmt(1234.5)).toBe('$1,234.50');
    expect(fmtMod.fmt0(null)).toBe('$0');
  });
});

describe('short dates', () => {
  test('one way to write a short date', () => {
    expect(mod.shortDate('2026-12-05')).toBe('Dec 5');
    expect(mod.monthBounds('2024-02')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    const thisYear = new Date().getFullYear();
    expect(mod.shortDateWithYear(`${thisYear}-03-01`)).toBe('Mar 1');
    expect(mod.shortDateWithYear(`${thisYear + 1}-03-01`)).toBe(`Mar 1, ${thisYear + 1}`);
  });

  test('longDate always has the year, and is null without a date', () => {
    expect(mod.longDate('2026-12-05')).toBe('Dec 5, 2026');
    expect(mod.longDate(null)).toBeNull();
    expect(mod.longDate('')).toBeNull();
  });
});

describe('dayAndTime', () => {
  const now = new Date(2026, 11, 10, 15, 0);
  test('today, yesterday, then the date', () => {
    expect(mod.dayAndTime(new Date(2026, 11, 10, 9, 5).toISOString(), now)).toBe('today, 9:05 AM');
    expect(mod.dayAndTime(new Date(2026, 11, 9, 14, 25).toISOString(), now)).toBe('yesterday, 2:25 PM');
    expect(mod.dayAndTime(new Date(2026, 11, 3, 14, 25).toISOString(), now)).toBe('Dec 3, 2:25 PM');
  });
  test('reads a server timestamp as UTC', () => {
    const utc = new Date(Date.UTC(2026, 11, 3, 14, 25));
    expect(mod.dayAndTime('2026-12-03 14:25:00', now)).toBe(mod.dayAndTime(utc.toISOString(), now));
  });
});
