import { test } from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { claudeClient, ClaudeError, DEFAULT_MODEL } from '../../src/clients/anthropic/claude-client.ts';
import { friendlyAskError } from '../../src/domains/ask/ask-service.ts';

const sdkThrowing = (err: unknown) => ({
  beta: {
    messages: {
      create: async () => {
        throw err;
      },
    },
  },
});

test("the Claude client sends Ask's request with the model and settings", async () => {
  const sent: object[] = [];
  const reply = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hi' }] };
  const client = claudeClient({
    beta: {
      messages: {
        create: async (params: object) => {
          sent.push(params);
          return reply;
        },
      },
    },
  });
  const messages = [{ role: 'user', content: 'Hello' }];
  assert.deepEqual(await client.reply({ system: 'S', tools: [{ name: 't' }], messages }), reply);
  assert.deepEqual(sent, [
    {
      model: DEFAULT_MODEL,
      max_tokens: 16000,
      system: 'S',
      tools: [{ name: 't' }],
      messages,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      cache_control: { type: 'ephemeral' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    },
  ]);
});

test("Anthropic's errors become a ClaudeError with what the app shows; others pass through", async () => {
  const headers = new Headers();
  const cases: [unknown, number, RegExp][] = [
    [new Anthropic.AuthenticationError(401, {}, 'x', headers), 502, /API key was rejected/],
    [new Anthropic.PermissionDeniedError(403, {}, 'x', headers), 502, /isn't allowed to use that model/],
    [new Anthropic.RateLimitError(429, {}, 'x', headers), 429, /busy right now/],
    [new Anthropic.APIConnectionError({ message: 'down' }), 502, /Couldn't reach Claude/],
    [new Anthropic.InternalServerError(529, {}, 'x', headers), 502, /Claude couldn't answer \(529\)/],
  ];
  for (const [raw, status, message] of cases) {
    const err = await claudeClient(sdkThrowing(raw))
      .reply({ system: '', tools: [], messages: [] })
      .catch((e: unknown) => e);
    assert.ok(err instanceof ClaudeError);
    assert.equal(err.status, status);
    assert.match(err.message, message);
    assert.deepEqual(friendlyAskError(err), { status, message: err.message });
  }
  const other = new TypeError('boom');
  const err = await claudeClient(sdkThrowing(other))
    .reply({ system: '', tools: [], messages: [] })
    .catch((e: unknown) => e);
  assert.equal(err, other);
  assert.equal(friendlyAskError(err), null);
});
