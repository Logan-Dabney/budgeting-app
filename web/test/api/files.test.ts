import { test, expect, beforeEach, afterEach, vi } from 'vitest';
import { fetchFile } from '../../src/api/files.ts';
import { ApiError, setToken } from '../../src/api/client.ts';

beforeEach(() => setToken('s_token'));
afterEach(() => {
  vi.unstubAllGlobals();
  setToken('');
});

test('a file comes back named, fetched with the session', async () => {
  const fetchMock = vi.fn(async () => new Response('Date,Account\r\n', { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  const file = await fetchFile('/export/transactions.csv?from=&to=', 'transactions.csv', 'text/csv');
  expect(file.name).toBe('transactions.csv');
  expect(file.type).toBe('text/csv');
  expect(await file.text()).toBe('Date,Account\r\n');
  expect(fetchMock).toHaveBeenCalledWith('/api/export/transactions.csv?from=&to=', {
    headers: { Authorization: 'Session s_token' },
  });
});

test("the server's message is the error, and a 401 locks the app", async () => {
  vi.stubGlobal('fetch', async () => Response.json({ error: 'from must be a day like 2026-01-31' }, { status: 400 }));
  await expect(fetchFile('/export/transactions.csv?from=x', 'a.csv', 'text/csv')).rejects.toThrow(
    new ApiError(400, 'from must be a day like 2026-01-31'),
  );

  const locked = vi.fn();
  window.addEventListener('budget:locked', locked);
  vi.stubGlobal('fetch', async () => new Response('', { status: 401 }));
  await expect(fetchFile('/export/all.json', 'a.json', 'application/json')).rejects.toBeInstanceOf(ApiError);
  expect(locked).toHaveBeenCalledOnce();
  window.removeEventListener('budget:locked', locked);
});
