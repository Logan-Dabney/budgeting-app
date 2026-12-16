import { test, expect, afterEach, vi } from 'vitest';
import { receiptObjectUrl } from '../../src/api/receipts.ts';
import { OFFLINE_TEXT } from '../../src/utils/errors.ts';

afterEach(() => vi.unstubAllGlobals());

test("can't reach the server, or a proxy's 502: says so in words", async () => {
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('Load failed');
  });
  await expect(receiptObjectUrl(1)).rejects.toThrow(OFFLINE_TEXT);
  vi.stubGlobal('fetch', async () => new Response('<html>Bad gateway</html>', { status: 502 }));
  await expect(receiptObjectUrl(1)).rejects.toThrow("The server isn't answering right now. Try again in a minute.");
});
