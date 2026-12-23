import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';

// client.ts keeps the token in module state, so each test gets a fresh copy
// (faceid.ts, imported after the reset, shares it).
let client: typeof import('../../src/api/client.ts');
let mod: typeof import('../../src/api/faceid.ts');
beforeEach(async () => {
  localStorage.clear();
  vi.resetModules();
  client = await import('../../src/api/client.ts');
  mod = await import('../../src/api/faceid.ts');
});
afterEach(() => vi.unstubAllGlobals());

const reply = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});
// The server's name for whoever is signed in, which the passcode goes out with.
const SAM = reply(200, { person: { name: 'Sam', role: 'member' } });
type FetchCall = [string, { method?: string; body?: string; headers?: Record<string, string> }];

describe('turning Face ID off', () => {
  test("signs in with the passcode, then removes this phone's key so it can be turned on again", async () => {
    client.setFaceIdOnThisDevice(true);
    localStorage.setItem('budget.faceid.key', 'cred-1');
    client.setToken('s_faceid');
    const fetch = vi.fn(async (url: FetchCall[0], _init: FetchCall[1]) =>
      url === '/api/info' ? SAM : url === '/api/login' ? reply(200, { token: 's_passcode' }) : reply(200, { ok: true }),
    );
    vi.stubGlobal('fetch', fetch);

    expect(await mod.turnOffFaceId('my-passcode')).toBe('removed');

    const calls = fetch.mock.calls.map(([url, init]) => `${init?.method} ${url}`);
    expect(calls).toEqual(['GET /api/info', 'POST /api/login', 'DELETE /api/passkeys/cred-1']);
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toEqual({
      name: 'Sam',
      passcode: 'my-passcode',
      remember: true,
    });
    // The key is deleted with the new passcode session, which outlives the Face ID one.
    expect(client.faceIdOnThisDevice()).toBe(false);
    expect(localStorage.getItem('budget.session')).toBe('s_passcode');
    expect(mod.faceIdKeyOnThisDevice()).toBe('');
  });

  test('without knowing who is signed in, no passcode is tried', async () => {
    client.setFaceIdOnThisDevice(true);
    const fetch = vi.fn(async (_url: string) => reply(500, { error: 'Something broke' }));
    vi.stubGlobal('fetch', fetch);
    await expect(mod.turnOffFaceId('my-passcode')).rejects.toThrow('Something broke');
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/info']);
    expect(client.faceIdOnThisDevice()).toBe(true);
  });

  test('a wrong passcode changes nothing', async () => {
    client.setFaceIdOnThisDevice(true);
    localStorage.setItem('budget.faceid.key', 'cred-1');
    vi.stubGlobal('fetch', async (url: string) =>
      url === '/api/info' ? SAM : reply(401, { error: 'Unauthorized', passcode: true }),
    );
    await expect(mod.turnOffFaceId('wrong')).rejects.toMatchObject({ status: 401 });
    expect(client.faceIdOnThisDevice()).toBe(true);
    expect(mod.faceIdKeyOnThisDevice()).toBe('cred-1');
  });

  test('without a known key it still turns off, and says the key is left', async () => {
    client.setFaceIdOnThisDevice(true);
    const fetch = vi.fn(async (url: string) => (url === '/api/info' ? SAM : reply(200, { token: 's_passcode' })));
    vi.stubGlobal('fetch', fetch);
    expect(await mod.turnOffFaceId('my-passcode')).toBe('unknown');
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/info', '/api/login']);
    expect(client.faceIdOnThisDevice()).toBe(false);
  });

  test("a key that isn't yours still turns it off here, and isn't called removed", async () => {
    localStorage.setItem('budget.faceid.key', 'cred-1');
    vi.stubGlobal('fetch', async (url: string) =>
      url === '/api/info'
        ? SAM
        : url === '/api/login'
          ? reply(200, { token: 's_passcode' })
          : reply(404, { error: 'Not found' }),
    );
    expect(await mod.turnOffFaceId('my-passcode')).toBe('not-yours');
    expect(client.faceIdOnThisDevice()).toBe(false);
    // Whoever's it is still sees it marked as this phone in their list.
    expect(mod.faceIdKeyOnThisDevice()).toBe('cred-1');
  });

  test("if removing the key fails, Face ID stays on and isn't kept signed in", async () => {
    client.setFaceIdOnThisDevice(true);
    localStorage.setItem('budget.faceid.key', 'cred-1');
    client.setToken('s_faceid');
    const fetch = vi.fn(async (url: FetchCall[0], _init: FetchCall[1]) =>
      url === '/api/info'
        ? SAM
        : url === '/api/login'
          ? reply(200, { token: 's_passcode' })
          : url === '/api/logout'
            ? reply(200, { ok: true })
            : reply(500, { error: 'Database is busy' }),
    );
    vi.stubGlobal('fetch', fetch);
    await expect(mod.turnOffFaceId('my-passcode')).rejects.toThrow('Database is busy');
    expect(client.faceIdOnThisDevice()).toBe(true);
    expect(mod.faceIdKeyOnThisDevice()).toBe('cred-1');
    expect(localStorage.getItem('budget.session')).toBeNull();
    // The passcode session it opened is ended on the server, and the Face ID one is kept.
    const logout = fetch.mock.calls.find(([url]) => url === '/api/logout');
    expect(logout?.[1]?.headers?.Authorization).toBe('Session s_passcode');
    expect(client.getToken()).toBe('s_faceid');
  });
});
