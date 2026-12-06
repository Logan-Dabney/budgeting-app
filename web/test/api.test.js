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

describe('sign-in storage', () => {
  test('the session is kept on the phone when asked, and moves to memory when Face ID is on', () => {
    mod.setToken('s_kept', { remember: true });
    expect(mod.getToken()).toBe('s_kept');
    expect(localStorage.getItem('budget.session')).toBe('s_kept');

    mod.setFaceIdOnThisDevice(true);
    expect(mod.faceIdOnThisDevice()).toBe(true);
    expect(localStorage.getItem('budget.session')).toBeNull();
    expect(mod.getToken()).toBe('s_kept');
    mod.setToken('s_faceid');
    expect(localStorage.getItem('budget.session')).toBeNull();
    expect(mod.getToken()).toBe('s_faceid');
  });

  test('signing out clears it', () => {
    mod.setToken('s_kept', { remember: true });
    mod.setToken('');
    expect(mod.getToken()).toBe('');
    expect(localStorage.getItem('budget.session')).toBeNull();
  });

  test('signIn sends the passcode only to /login and keeps the session it gets back', async () => {
    const fetch = vi.fn(async () => reply(200, { token: 's_new' }));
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
    expect(mod.getToken()).toBe('s_upgraded');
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
    expect(mod.getToken()).toBe('');
  });
});

describe('api()', () => {
  test('sends the token and JSON body, and returns the reply', async () => {
    const fetch = vi.fn(async () => reply(200, { ok: 1 }));
    vi.stubGlobal('fetch', fetch);
    mod.setToken('s_pass');
    expect(await mod.api('/goals', { method: 'POST', body: { name: 'Trip' } })).toEqual({ ok: 1 });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/api/goals');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Session s_pass');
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
    mod.setToken('s_expired');
    await expect(mod.api('/items')).rejects.toThrow('Unauthorized');
    expect(locked).toHaveBeenCalledTimes(1);
    // Not signed in (a wrong passcode on the lock screen): no event.
    mod.setToken('');
    await expect(mod.api('/items')).rejects.toThrow();
    expect(locked).toHaveBeenCalledTimes(1);
    window.removeEventListener('budget:locked', locked);
  });
});
