import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';

// api.js keeps the token in module state, so each test gets a fresh copy.
let mod;
beforeEach(async () => {
  localStorage.clear();
  vi.resetModules();
  mod = await import('../src/api.js');
});
afterEach(() => vi.unstubAllGlobals());

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

describe('passcode storage', () => {
  test('the passcode is kept on the phone, unless Face ID is on', () => {
    mod.setPasscode('my-passcode');
    expect(mod.getPasscode()).toBe('my-passcode');
    expect(localStorage.getItem('budget.passcode')).toBe('my-passcode');

    mod.setFaceIdOnThisDevice(true);
    expect(mod.faceIdOnThisDevice()).toBe(true);
    // Moved to memory only.
    expect(localStorage.getItem('budget.passcode')).toBeNull();
    expect(mod.getPasscode()).toBe('my-passcode');
    mod.setPasscode('s_session');
    expect(localStorage.getItem('budget.passcode')).toBeNull();
    expect(mod.getPasscode()).toBe('s_session');
  });

  test('signing out clears it', () => {
    mod.setPasscode('my-passcode');
    mod.setPasscode('');
    expect(mod.getPasscode()).toBe('');
    expect(localStorage.getItem('budget.passcode')).toBeNull();
  });
});

describe('api()', () => {
  test('sends the token and JSON body, and returns the reply', async () => {
    const fetch = vi.fn(async () => reply(200, { ok: 1 }));
    vi.stubGlobal('fetch', fetch);
    mod.setPasscode('pass');
    expect(await mod.api('/goals', { method: 'POST', body: { name: 'Trip' } })).toEqual({ ok: 1 });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/api/goals');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer pass');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ name: 'Trip' });
  });

  test("a failed request throws ApiError with the server's message", async () => {
    vi.stubGlobal('fetch', async () => reply(400, { error: 'name is required' }));
    const err = await mod.api('/goals').catch((e) => e);
    expect(err).toBeInstanceOf(mod.ApiError);
    expect(err.status).toBe(400);
    expect(err.message).toBe('name is required');
  });

  test('a 401 while signed in sends the budget:locked event', async () => {
    vi.stubGlobal('fetch', async () => reply(401, { error: 'Unauthorized' }));
    const locked = vi.fn();
    window.addEventListener('budget:locked', locked);
    mod.setPasscode('expired');
    await expect(mod.api('/items')).rejects.toThrow('Unauthorized');
    expect(locked).toHaveBeenCalledTimes(1);
    // Not signed in (a wrong passcode on the lock screen): no event.
    mod.setPasscode('');
    await expect(mod.api('/items')).rejects.toThrow();
    expect(locked).toHaveBeenCalledTimes(1);
    window.removeEventListener('budget:locked', locked);
  });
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

  test('labels', () => {
    expect(mod.monthLabel('2026-02')).toBe('February 2026');
    expect(mod.dayLabel('2026-12-05')).toBe('Sat, Dec 5');
    expect(mod.fmt(1234.5)).toBe('$1,234.50');
    expect(mod.fmt0(null)).toBe('$0');
  });
});
