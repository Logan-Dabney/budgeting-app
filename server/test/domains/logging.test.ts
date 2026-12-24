// The log (issue #102): what goes in the file, how it stays small, and that no secret gets in.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LogService } from '../../src/domains/logging/log-service.ts';
import { maskSecrets } from '../../src/domains/logging/mask.ts';
import type { LogEntry } from '../../src/domains/logging/types/log.ts';
import { openDatabase } from '../../src/db/index.ts';
import { getConfigSecrets, loadConfig } from '../../src/config/config.ts';
import { PlaidError } from '../../src/clients/plaid/plaid-client.ts';
import { fakePlaid } from '../fakes.ts';
import { buildTestWiring } from '../wiring.ts';

const MINUTE = 60 * 1000;

function setUp(t: TestContext, { maxFileBytes, secrets = [] }: { maxFileBytes?: number; secrets?: string[] } = {}) {
  const parent = mkdtempSync(join(tmpdir(), 'log-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const directory = join(parent, 'logs');
  const printed: string[] = [];
  for (const method of ['log', 'warn', 'error'] as const)
    t.mock.method(console, method, (line: string) => void printed.push(line));
  let clock = Date.UTC(2026, 11, 22, 18);
  const build = () =>
    new LogService({ directory, getSecrets: () => secrets, maxFileBytes, now: () => new Date(clock) });
  const path = join(directory, 'budget.log');
  const previous = join(directory, 'budget.previous.log');
  const read = (file = path): LogEntry[] =>
    readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  return { directory, path, previous, printed, build, read, log: build(), advance: (ms: number) => (clock += ms) };
}

test('errors and warnings go to the file and the console, info only to the console', (t) => {
  const { log, read, printed } = setUp(t);
  log.logInfo('started');
  log.logWarning('a bank needs\na new sign-in');
  log.logError('Saving failed', new Error('disk full'));
  const [warning, error, ...rest] = read();
  assert.deepEqual(rest, []);
  assert.deepEqual(warning, {
    time: '2026-12-22T18:00:00.000Z',
    level: 'warning',
    message: 'a bank needs a new sign-in',
  });
  assert.equal(error.message, 'Saving failed: disk full');
  assert.match(error.stack ?? '', /^Error\n {4}at /);
  assert.equal(printed[0], '2026-12-22T18:00:00.000Z INFO started');
  assert.equal(printed[1], '2026-12-22T18:00:00.000Z WARNING a bank needs a new sign-in');
  assert.match(printed[2], /ERROR Saving failed: disk full\nError\n {4}at /);
});

test('only an error’s message and stack are logged, never what else it carries', (t) => {
  const { log, path, printed } = setUp(t);
  const err = Object.assign(new Error('Request failed'), { config: { headers: { 'PLAID-SECRET': 'in-a-header' } } });
  log.logError('Sync failed', err);
  log.logError('Sync failed', { message: 'odd', token: 'in-a-header' });
  const all = readFileSync(path, 'utf8') + printed.join('\n');
  assert.match(all, /Sync failed: odd/);
  assert.ok(!all.includes('in-a-header'));
});

test('a secret inside a message or a stack is blanked, before the JSON hides it', (t) => {
  const passphrase = 'say "friend" and\\enter';
  const { log, path, printed } = setUp(t, { secrets: [passphrase, 'plaid-secret-1'] });
  log.logError('Failed', new Error(`with ${passphrase} and plaid-secret-1`));
  const all = readFileSync(path, 'utf8') + printed.join('\n');
  assert.match(all, /with \[hidden\] and \[hidden\]/);
  for (const part of ['friend', 'plaid-secret-1']) assert.ok(!all.includes(part), part);
});

test('tokens, logins in addresses and login headers are blanked without being settings', () => {
  const mask = (text: string) => maskSecrets(text, []);
  assert.equal(
    mask('GET https://user:p@ss@beta-bridge.simplefin.org/simplefin failed'),
    'GET https://[hidden]@beta-bridge.simplefin.org/simplefin failed',
  );
  assert.equal(mask('token access-production-1b2c-3d4e is bad'), 'token [hidden] is bad');
  assert.equal(mask('Authorization: Basic dXNlcjpwYXNz'), 'Authorization: Basic [hidden]');
  const claim = 'https://bridge.simplefin.org/simplefin/claim/ABC123';
  assert.equal(mask(claim), 'https://bridge.simplefin.org/simplefin/claim/[hidden]');
  assert.equal(mask(`token ${Buffer.from(claim).toString('base64')}`), 'token [hidden]');
  assert.equal(mask(`session s_${'a-B_'.repeat(11).slice(0, 43)}`), 'session [hidden]');
  const plain = 'See https://plaid.com/docs/errors/ or write to me@example.com';
  assert.equal(mask(plain), plain);
});

test('text from outside cannot start a line of its own or send codes to the terminal', (t) => {
  const { log, printed, read } = setUp(t);
  log.logError('Odd\u001b[2J', new Error('one\n2026-12-22T18:00:00.000Z ERROR forged\u009b31m \u202e'));
  const lines = printed[0].split('\n');
  assert.equal(lines[0].replace(/^\S+ /, ''), 'ERROR Odd[2J: one 2026-12-22T18:00:00.000Z ERROR forged31m');
  assert.equal(lines[1], 'Error');
  for (const line of lines.slice(2)) assert.match(line, /^ {4}at /);
  const all = printed[0] + read()[0].message + read()[0].stack;
  for (const code of ['\u001b', '\u009b', '\u202e']) assert.ok(!all.includes(code));
});

test('a secret that is a common short word, or part of another, does not garble or leak', () => {
  assert.equal(maskSecrets('demo mode is on', ['demo']), 'demo mode is on');
  assert.equal(maskSecrets('a day', [' day     ']), 'a day');
  assert.equal(maskSecrets('x=longer-secret-1', ['longer-s', 'longer-secret-1']), 'x=[hidden]');
  assert.equal(maskSecrets('q=a%20b%26c%20d%20e', ['a b&c d e']), 'q=[hidden]');
  assert.equal(maskSecrets('"a-key-1234" is invalid', ['a-key-1234\n']), '"[hidden]" is invalid');
});

test('every secret setting is one the log blanks, but not demo mode’s public passcode', () => {
  const env = {
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    APP_PASSCODE: 'the-passcode-1',
    PLAID_CLIENT_ID: 'the-client-id',
    PLAID_SECRET: 'the-plaid-secret',
    ANTHROPIC_API_KEY: 'the-claude-key',
    RENTCAST_API_KEY: 'the-rentcast-key',
    BACKUP_PASSPHRASE: 'the-passphrase',
    VAPID_PRIVATE_KEY: 'the-push-key',
  };
  assert.deepEqual(getConfigSecrets(loadConfig(env)).sort(), Object.values(env).sort());
  assert.ok(!getConfigSecrets(loadConfig({ DEMO_MODE: 'true' })).includes('demo-passcode'));
});

test('a message that keeps coming is written once an hour, with how often it came', (t) => {
  const { log, read, printed, advance } = setUp(t);
  for (let i = 0; i < 61; i++) {
    log.logError('Syncing new banks failed');
    if (i === 30) log.logError('Backup failed');
    advance(MINUTE);
  }
  assert.deepEqual(
    read().map(({ message, repeats }) => [message, repeats]),
    [
      ['Syncing new banks failed', undefined],
      ['Backup failed', undefined],
      ['Syncing new banks failed', 59],
    ],
  );
  assert.equal(printed.length, 62, 'the console still has every one');
});

test('a full file becomes the previous one, so two files are the most and the newest line is kept', (t) => {
  const { log, path, previous, read } = setUp(t, { maxFileBytes: 1000 });
  for (let i = 0; i < 50; i++) {
    log.logError(`problem ${i}`);
    assert.equal(read().at(-1)?.message, `problem ${i}`);
    assert.ok(statSync(path).size <= 1000);
  }
  assert.ok(statSync(previous).size <= 1000);
  const both = [...read(previous), ...read()].map((e) => e.message);
  assert.deepEqual(
    both,
    Array.from({ length: both.length }, (_, i) => `problem ${50 - both.length + i}`),
  );
});

test('after a restart it goes on in the same file, past a line a crash cut short', (t) => {
  const { log, build, path } = setUp(t);
  log.logError('one');
  appendFileSync(path, '{"time":"2026-');
  build().logError('two');
  const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean);
  assert.equal(lines.length, 3);
  assert.equal(JSON.parse(lines[2]).message, 'two');
});

test('a file that cannot be written breaks nothing, is said once, and is tried again', (t) => {
  const { log, directory, printed, read } = setUp(t);
  writeFileSync(directory, 'in the way');
  log.logError('one');
  log.logError('two');
  assert.deepEqual(
    printed.map((line) => line.replace(/^\S+ (?=ERROR)/, '').replace(/: E.*/, '')),
    ['ERROR one', "The log file can't be written", 'ERROR two'],
  );
  rmSync(directory);
  log.logError('one');
  assert.deepEqual(
    read().map((e) => e.message),
    ['one'],
  );
});

test('recent problems are the newest first, each once with how often it came, from both files', (t) => {
  const { log, build, previous, path, advance } = setUp(t, { maxFileBytes: 250 });
  assert.deepEqual(log.getRecentProblems(), []);
  log.logWarning('sync failed');
  advance(30 * MINUTE);
  log.logWarning('sync failed'); // counted, not written
  log.logError('backup failed');
  advance(31 * MINUTE);
  log.logWarning('sync failed');
  log.logError('sync failed');
  assert.ok(existsSync(previous), 'the file was full once');
  appendFileSync(path, '{"time":"2026-\n[]\n');
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 22, 18, minute)).toISOString();
  assert.deepEqual(build().getRecentProblems(), [
    { level: 'error', message: 'sync failed', count: 1, firstAt: at(61), lastAt: at(61) },
    { level: 'warning', message: 'sync failed', count: 3, firstAt: at(0), lastAt: at(61) },
    { level: 'error', message: 'backup failed', count: 1, firstAt: at(30), lastAt: at(30) },
  ]);
});

test('at most 50 recent problems, and an error, not none, when the file cannot be read', (t) => {
  const { log, path } = setUp(t);
  for (let i = 0; i < 60; i++) log.logError(`problem ${i}`);
  const problems = log.getRecentProblems();
  assert.deepEqual([problems.length, problems[0].message, problems[49].message], [50, 'problem 59', 'problem 10']);
  rmSync(path);
  mkdirSync(path);
  assert.throws(() => log.getRecentProblems(), { status: 500, message: "The log file can't be read." });
});

test('a problem still going on counts and dates what the file does not have yet, and comes first', (t) => {
  const { log, advance } = setUp(t);
  log.logWarning('sync failed');
  advance(MINUTE);
  log.logError('backup failed');
  advance(MINUTE);
  log.logWarning('sync failed');
  advance(MINUTE);
  log.logWarning('sync failed');
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 22, 18, minute)).toISOString();
  const expected = [
    { level: 'warning', message: 'sync failed', count: 3, firstAt: at(0), lastAt: at(3) },
    { level: 'error', message: 'backup failed', count: 1, firstAt: at(1), lastAt: at(1) },
  ];
  assert.deepEqual(log.getRecentProblems(), expected);
  // Asking again counts nothing twice, nor does the line that says how often it came.
  assert.deepEqual(log.getRecentProblems(), expected);
  advance(60 * MINUTE);
  log.logWarning('sync failed');
  assert.deepEqual(log.getRecentProblems()[0], { ...expected[0], count: 4, lastAt: at(63) });
});

test('what comes while the file cannot be written is still counted', (t) => {
  const { log, path, advance } = setUp(t);
  log.logWarning('sync failed');
  const lines = readFileSync(path);
  rmSync(path);
  mkdirSync(path); // a folder in its place: nothing can be added
  advance(61 * MINUTE);
  log.logWarning('sync failed');
  log.logWarning('sync failed');
  rmSync(path, { recursive: true });
  writeFileSync(path, lines);
  assert.equal(log.getRecentProblems()[0].count, 3);
  log.logWarning('sync failed');
  assert.equal(log.getRecentProblems()[0].count, 4);
});

test('a thrown value that cannot be read, or secrets that cannot be, never throw from the log', (t) => {
  const { log, directory, printed } = setUp(t);
  const trap = {
    get message() {
      throw new Error('no');
    },
  };
  log.logError('odd', trap);
  assert.deepEqual(printed, ['A message could not be logged.']);
  assert.ok(!existsSync(directory));
});

test('each failed sync is logged once, whoever asked for it; an unknown cause comes with its error', async () => {
  const db = openDatabase(':memory:');
  let failure: Error = new PlaidError('ITEM_LOGIN_REQUIRED', 'ITEM_LOGIN_REQUIRED: login again');
  const fail = async () => {
    throw failure;
  };
  const link = { exchangePublicToken: async () => ({ item_id: 'i', access_token: 'access-sandbox-1' }) };
  const { services, logService } = buildTestWiring(db, { plaid: fakePlaid({ link, sync: { transactions: fail } }) });
  await services.linkService.linkConnection({
    publicToken: 'p',
    institution: { name: 'First Bank' },
    kind: 'bank',
    linkedBy: 1,
  });
  const expected = {
    level: 'warning',
    message: 'Syncing First Bank failed: the bank needs you to sign in again (ITEM_LOGIN_REQUIRED)',
  };
  assert.deepEqual(logService.lines, [expected]);
  await services.syncService.syncAllConnections('button');
  assert.deepEqual(logService.lines, [expected, expected]);
  failure = new Error('socket hang up');
  await services.syncService.syncAllConnections('auto');
  assert.deepEqual(logService.lines[2], { level: 'warning', message: 'Syncing First Bank failed', err: failure });
});

test('a failed backup is logged, from the button too', () => {
  const { services, logService } = buildTestWiring(openDatabase(':memory:'));
  const result = services.backupService.runBackupAndRecord({
    dir: '/no/such/folder',
    passphrase: 'long enough phrase',
  });
  assert.equal(result.ok, false);
  assert.equal(logService.lines.length, 1);
  assert.equal(logService.lines[0].message, 'Backup failed');
});

test('an investment activity failure nobody foresaw keeps its error', async () => {
  const failure = new TypeError('x is not a function');
  const plaid = fakePlaid({
    link: { exchangePublicToken: async () => ({ item_id: 'i', access_token: 'access-sandbox-1' }) },
    sync: {
      holdings: async () => ({ accounts: [], holdings: [], securities: [] }) as never,
      investmentTransactions: async () => {
        throw failure;
      },
    },
  });
  const { services, logService } = buildTestWiring(openDatabase(':memory:'), { plaid });
  await services.linkService.linkConnection({
    linkedBy: 1,
    publicToken: 'p',
    institution: { name: 'Broker' },
    kind: 'investments',
  });
  assert.deepEqual(logService.lines, [
    { level: 'warning', message: "Syncing Broker's investment activity failed", err: failure },
  ]);
});
