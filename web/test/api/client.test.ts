import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { OFFLINE_TEXT } from '../../src/utils/errors.ts';

// client.ts keeps the token in module state, so each test gets a fresh copy.
let mod: typeof import('../../src/api/client.ts');
beforeEach(async () => {
  localStorage.clear();
  vi.resetModules();
  mod = await import('../../src/api/client.ts');
});
afterEach(() => vi.unstubAllGlobals());

const reply = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});
// What fetch was called with.
type FetchCall = [string, { method: string; headers: Record<string, string>; body: string }];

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
});

describe('api()', () => {
  test('sends the token and JSON body, and returns the reply', async () => {
    const fetch = vi.fn(async (..._args: FetchCall) => reply(200, { ok: 1 }));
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

describe('api() with text', () => {
  test('an answer of null is passed on: the server knows no app for that file', async () => {
    vi.stubGlobal('fetch', async () => reply(200, null));
    expect(await mod.api('/imports/app/preview', { method: 'POST', text: 'Date,Amount' })).toBeNull();
  });

  test('sends a file as plain text, not JSON', async () => {
    const fetch = vi.fn(async (..._args: FetchCall) => reply(201, { added: 2 }));
    vi.stubGlobal('fetch', fetch);
    mod.setToken('s_pass');
    expect(await mod.api('/imports?account_id=a', { method: 'POST', text: 'Date,Amount\n' })).toEqual({ added: 2 });
    const [, init] = fetch.mock.calls[0];
    expect(init.headers['Content-Type']).toBe('text/plain');
    expect(init.body).toBe('Date,Amount\n');
  });
});

describe('api() errors', () => {
  test('a wrong passcode while signed in does not lock the app', async () => {
    vi.stubGlobal('fetch', async () => reply(401, { error: 'Unauthorized', passcode: true }));
    const locked = vi.fn();
    window.addEventListener('budget:locked', locked);
    mod.setToken('s_signed_in');
    await expect(mod.api('/passkey/register/options', { method: 'POST', body: { passcode: 'x' } })).rejects.toThrow();
    await expect(mod.api('/login', { method: 'POST', body: { passcode: 'x' } })).rejects.toThrow();
    await expect(mod.api('/config', { method: 'PUT', body: { passcode: 'x' } })).rejects.toThrow();
    expect(locked).not.toHaveBeenCalled();
    window.removeEventListener('budget:locked', locked);
  });

  test('an ended session on a passcode call still locks the app', async () => {
    // requireSignIn answers before the passcode is checked, without the passcode mark.
    vi.stubGlobal('fetch', async () => reply(401, { error: 'Unauthorized' }));
    const locked = vi.fn();
    window.addEventListener('budget:locked', locked);
    mod.setToken('s_ended');
    await expect(mod.api('/passkey/register/options', { method: 'POST', body: { passcode: 'x' } })).rejects.toThrow();
    expect(locked).toHaveBeenCalledTimes(1);
    window.removeEventListener('budget:locked', locked);
  });

  test("can't reach the server: says so, instead of the browser's text", async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Load failed');
    });
    await expect(mod.api('/items')).rejects.toThrow(OFFLINE_TEXT);
  });

  test('a 5xx with no message of its own says the server is not answering', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError('not JSON');
      },
    }));
    await expect(mod.api('/items')).rejects.toThrow("The server isn't answering right now. Try again in a minute.");
  });
});
