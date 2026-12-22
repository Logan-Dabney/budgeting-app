// The real server process: what it leaves in the log file when it can't start or crashes.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SERVER = join(import.meta.dirname, '../../src/index.ts');

function setUp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'startup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Runs until it stops by itself.
  const run = async ({ port = '0', nodeArgs = [] as string[] } = {}) => {
    const child = spawn(process.execPath, [...nodeArgs, SERVER], {
      cwd: dir, // no .env here
      env: { PATH: process.env.PATH, DEMO_MODE: 'true', PORT: port, DATABASE_PATH: join(dir, 'budget.db') },
      timeout: 20_000,
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    const [code] = await once(child, 'close');
    const file = readFileSync(join(dir, 'logs', 'budget.log'), 'utf8');
    return {
      code,
      output,
      file,
      entries: file
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
    };
  };
  return { dir, run };
}

test('a port in use stops it with an error, not as if it were listening', async (t) => {
  const { run } = setUp(t);
  const other = createServer().listen(0, '127.0.0.1');
  await once(other, 'listening');
  t.after(() => other.close());
  const { code, output, entries } = await run({ port: String((other.address() as AddressInfo).port) });
  assert.equal(code, 1);
  assert.doesNotMatch(output, /listening on/);
  assert.equal(entries.length, 1);
  assert.match(entries[0].message, /^The server can't listen on 127\.0\.0\.1:\d+: .*EADDRINUSE/);
});

test('a database that cannot be opened is in the file', async (t) => {
  const { dir, run } = setUp(t);
  writeFileSync(join(dir, 'budget.db'), 'this is not a database, only some text that is long enough to be read as one');
  const { code, entries } = await run();
  assert.equal(code, 1);
  assert.match(entries[0].message, /^The server stopped because of an error: .*not a database/);
});

test('a crash is in the file, without the headers its error carries', async (t) => {
  const { dir, run } = setUp(t);
  const crash = join(dir, 'crash.mjs');
  writeFileSync(
    crash,
    // Fails once the server says it is up.
    `const log = console.log;
    console.log = (line) => {
      log(line);
      if (!line.includes('listening on')) return;
      Promise.reject(Object.assign(new Error('boom'), { config: { headers: { 'PLAID-SECRET': 'in-a-header' } } }));
    };`,
  );
  const { code, output, file, entries } = await run({ nodeArgs: ['--import', crash] });
  assert.equal(code, 1);
  assert.match(output, /listening on/);
  assert.equal(entries[0].message, 'The server stopped because of an error: boom');
  assert.ok(entries[0].stack);
  assert.ok(!(output + file).includes('in-a-header'));
});
