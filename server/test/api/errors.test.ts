// The error handler (api/middleware/errors.ts): what the caller gets, and what goes in the log.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../src/app.ts';
import { createErrorHandler } from '../../src/api/middleware/errors.ts';
import { openDatabase } from '../../src/db/index.ts';
import { fakeLog } from '../fakes.ts';
import { buildTestWiring } from '../wiring.ts';

const PASSCODE = 'a-long-passcode';

async function start(t: TestContext, { demo = false } = {}) {
  const webDist = mkdtempSync(join(tmpdir(), 'web-'));
  t.after(() => rmSync(webDist, { recursive: true, force: true }));
  writeFileSync(join(webDist, 'index.html'), '<p>app</p>');
  const db = openDatabase(':memory:');
  const config = { appPasscode: PASSCODE, webDist, demo };
  const wiring = buildTestWiring(db, { config });
  const server = createApp({ ...wiring, getConfig: () => config }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { db, url, logService: wiring.logService, lines: wiring.logService.lines };
}

test('a request that cannot be taken gets its 4xx and never reaches the log, so nobody can fill it', async (t) => {
  const { url, lines } = await start(t);
  const status = async (path: string, init?: RequestInit) => (await fetch(url + path, init)).status;
  assert.equal(await status('/'), 200);
  assert.equal(await status('/any', { headers: { Range: 'bytes=99999999-' } }), 416);
  assert.equal(await status('/any', { headers: { 'If-Match': '"no"' } }), 412);
  const auth = { Authorization: `Passcode ${PASSCODE}` };
  assert.equal(await status('/api/passkeys/%zz', { method: 'DELETE', headers: auth }), 400);
  const json = { 'Content-Type': 'application/json' };
  assert.equal(await status('/api/login', { method: 'POST', headers: json, body: '{' }), 400);
  assert.equal(await status('/api/login', { method: 'POST', headers: json, body: `"${'x'.repeat(200_000)}"` }), 413);
  assert.deepEqual(lines, []);
});

test('a failure that is thrown on is logged once, with what caused it', async (t) => {
  const { db, url, lines } = await start(t);
  db.exec('DROP TABLE simplefin_links');
  const res = await fetch(`${url}/api/link/simplefin`, {
    method: 'POST',
    headers: { Authorization: `Passcode ${PASSCODE}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 't', setupToken: 't', setup_token: 't' }),
  });
  assert.equal(res.status, 500);
  assert.match(((await res.json()) as { error: string }).error, /^SimpleFIN accepted the token/);
  assert.equal(lines.length, 1);
  assert.match(lines[0].message, /^POST \/api\/link\/simplefin failed: SimpleFIN accepted the token/);
  assert.match(String(lines[0].err), /simplefin_links/);
});

test('recent problems need sign-in, and demo mode shows none', async (t) => {
  const problem = { level: 'error' as const, message: 'x', count: 1, firstAt: 'a', lastAt: 'a' };
  const get = async (demo: boolean, headers: Record<string, string>) => {
    const { url, logService } = await start(t, { demo });
    logService.getRecentProblems = () => [problem];
    const res = await fetch(`${url}/api/problems`, { headers });
    return [res.status, await res.json()];
  };
  const auth = { Authorization: `Passcode ${PASSCODE}` };
  assert.deepEqual(await get(false, {}), [401, { error: 'Unauthorized' }]);
  assert.deepEqual(await get(false, auth), [200, { problems: [problem] }]);
  assert.deepEqual(await get(true, auth), [200, { problems: [] }]);
});

function respond(err: unknown, headersSent = false) {
  const log = fakeLog();
  const answer = { status: 0, destroyed: false };
  const res = {
    headersSent,
    destroy: () => void (answer.destroyed = true),
    status: (code: number) => {
      answer.status = code;
      return { json: () => {} };
    },
  };
  createErrorHandler(log)(err, { method: 'GET', path: '/api/x' }, res as never, () => {});
  return { ...answer, lines: log.lines };
}

test("an outside service's 4xx is not passed on as the caller's", () => {
  const err = Object.assign(new Error('bad key'), { status: 401 });
  assert.deepEqual(respond(err), {
    status: 500,
    destroyed: false,
    lines: [{ level: 'error', message: 'GET /api/x failed', err }],
  });
});

test('an error halfway through an answer ends it, and is logged', () => {
  const err = new Error('stream broke');
  assert.deepEqual(respond(err, true), {
    status: 0,
    destroyed: true,
    lines: [{ level: 'error', message: 'GET /api/x failed', err }],
  });
});
