import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';

// client.ts keeps the token in module state, so each test gets a fresh copy
// (auth.ts, imported after the reset, shares it).
let client: typeof import('../../src/api/client.ts');
let mod: typeof import('../../src/api/auth.ts');
beforeEach(async () => {
  localStorage.clear();
  vi.resetModules();
  client = await import('../../src/api/client.ts');
  mod = await import('../../src/api/auth.ts');
});
afterEach(() => vi.unstubAllGlobals());

const reply = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});
// What fetch was called with.
type FetchCall = [string, { body: string }];

describe('sign-in storage', () => {
  test('signIn sends the passcode only to /login and keeps the session it gets back', async () => {
    const fetch = vi.fn(async (..._args: FetchCall) => reply(200, { token: 's_new' }));
    vi.stubGlobal('fetch', fetch);
    await mod.signIn('my-passcode');
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/api/login');
    expect(JSON.parse(init.body)).toEqual({ passcode: 'my-passcode', remember: true });
    expect(localStorage.getItem('budget.session')).toBe('s_new');
    expect(localStorage.getItem('budget.passcode')).toBeNull();
  });

  test('a passcode kept by an older version is traded for a session, then forgotten', async () => {
    localStorage.setItem('budget.passcode', 'old-passcode');
    vi.stubGlobal('fetch', async () => reply(200, { token: 's_upgraded' }));
    await mod.upgradeStoredPasscode();
    expect(localStorage.getItem('budget.passcode')).toBeNull();
    expect(client.getToken()).toBe('s_upgraded');
  });

  test('offline, the old passcode is kept to try again; a wrong one is dropped', async () => {
    localStorage.setItem('budget.passcode', 'old-passcode');
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    await mod.upgradeStoredPasscode();
    expect(localStorage.getItem('budget.passcode')).toBe('old-passcode');
    vi.stubGlobal('fetch', async () => reply(401, { error: 'Unauthorized' }));
    await mod.upgradeStoredPasscode();
    expect(localStorage.getItem('budget.passcode')).toBeNull();
    expect(client.getToken()).toBe('');
  });
});
