import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring } from '../wiring.ts';
import { createAskLimiter } from '../../src/domains/ask/limits.ts';
import { askLimit } from '../../src/config/limits.ts';
import { loadConfig } from '../../src/config/config.ts';

test('a new limit applies at once and the count carries on', () => {
  let limits = { perHour: 5, perDay: 5 };
  const limiter = createAskLimiter(
    () => limits,
    () => 0,
  );
  assert.equal(limiter.take(), null);
  assert.equal(limiter.take(), null);
  limits = { perHour: 2, perDay: 5 };
  assert.match(limiter.take().message, /2 questions this hour/);
});

test('the Ask limiter counts per hour and per day', () => {
  let t = 0;
  const limiter = createAskLimiter(
    () => ({ perHour: 2, perDay: 3 }),
    () => t,
  );
  assert.equal(limiter.take(), null);
  assert.equal(limiter.take(), null);
  const hourly = limiter.take();
  assert.match(hourly.message, /2 questions this hour/);
  assert.equal(hourly.retryAfter, 3600);
  t = 60 * 60 * 1000; // an hour later
  assert.equal(limiter.take(), null);
  assert.match(limiter.take().message, /3 questions today/);
  t = 25 * 60 * 60 * 1000; // the next day
  assert.equal(limiter.take(), null);
  // 0 means no limit.
  const open = createAskLimiter(
    () => ({ perHour: 0, perDay: 0 }),
    () => 0,
  );
  for (let i = 0; i < 500; i++) assert.equal(open.take(), null);
});

test('after a limit is lowered, the wait is until there is room under the new one', () => {
  let limits = { perHour: 5, perDay: 0 };
  let t = 0;
  const limiter = createAskLimiter(
    () => limits,
    () => t,
  );
  for (const minute of [0, 10, 20, 30]) {
    t = minute * 60_000;
    assert.equal(limiter.take(), null);
  }
  limits = { perHour: 2, perDay: 0 };
  const { retryAfter } = limiter.take();
  assert.equal(retryAfter, 50 * 60); // the question at minute 20 has to pass, at minute 80
  t += retryAfter * 1000;
  assert.equal(limiter.take(), null);
});

test('Ask limits come from the environment', () => {
  assert.equal(askLimit(undefined, 20, 'X'), 20);
  assert.equal(askLimit('0', 20, 'X'), 0);
  assert.equal(askLimit('5', 20, 'X'), 5);
  assert.throws(() => askLimit('-1', 20, 'X'), /X must be/);
  assert.throws(() => askLimit('lots', 20, 'X'), /X must be/);
  const env = {
    PLAID_CLIENT_ID: 'a',
    PLAID_SECRET: 'b',
    ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    APP_PASSCODE: 'a-long-passcode',
  };
  assert.deepEqual(loadConfig(env).askLimits, { perHour: 20, perDay: 100 });
  assert.deepEqual(loadConfig({ ...env, ASK_LIMIT_PER_HOUR: '3', ASK_LIMIT_PER_DAY: '0' }).askLimits, {
    perHour: 3,
    perDay: 0,
  });
});

test('POST /api/ask returns 429 once the limit is reached', async (t) => {
  const passcode = 'test-passcode-123';
  let asked = 0;
  // A Claude that answers at once, counting the questions that reach it.
  const claude = {
    reply: async () => {
      asked++;
      return { content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' };
    },
  };
  const config = {
    appPasscode: passcode,
    encryptionKey: randomBytes(32),
    plaidEnv: 'sandbox',
    askLimits: { perHour: 2, perDay: 10 },
  };
  const app = createApp({ ...buildTestWiring(openDatabase(':memory:'), { claude, config }), getConfig: () => config });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  const post = () =>
    fetch(`http://127.0.0.1:${server.address().port}/api/ask`, {
      method: 'POST',
      headers: { Authorization: `Passcode ${passcode}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'How much on food?' }),
    });
  assert.equal((await post()).status, 200);
  assert.equal((await post()).status, 200);
  const third = await post();
  assert.equal(third.status, 429);
  assert.ok(Number(third.headers.get('retry-after')) > 0);
  assert.match((await third.json()).error, /this hour/);
  assert.equal(asked, 2);
});
