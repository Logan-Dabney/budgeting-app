// Claude, for "Ask your budget": the only code that calls Anthropic's SDK. The
// API key stays in here; the rest of the server gets the IClaudeClient
// (interfaces/claude-client.ts). What to ask and the tools Claude may use are in
// domains/ask/ask-service.ts.
import Anthropic from '@anthropic-ai/sdk';
import { HttpError } from '../../utils/http-errors.ts';
import type { IClaudeClient } from './interfaces/claude-client.ts';

export const DEFAULT_MODEL = 'claude-opus-5-5';

/** The SDK method the client uses (tests pass a stand-in shaped like Anthropic's SDK). */
export type AnthropicSdk = {
  beta: { messages: { create(params: object): Promise<unknown> } };
};

/** A failed Ask call: the status and message the app shows, and nothing from the request. */
export class ClaudeError extends HttpError {}

// Anthropic's errors in words the app can show. Anything else (not from the
// API) is passed on as it is.
export function toClaudeError(err: unknown): unknown {
  if (err instanceof Anthropic.AuthenticationError)
    return new ClaudeError(502, 'The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in the server .env.');
  if (err instanceof Anthropic.PermissionDeniedError)
    return new ClaudeError(502, "This Anthropic API key isn't allowed to use that model.");
  if (err instanceof Anthropic.RateLimitError)
    return new ClaudeError(429, 'Claude is busy right now. Try again in a minute.');
  if (err instanceof Anthropic.APIConnectionError)
    return new ClaudeError(502, "Couldn't reach Claude. Check the server's internet connection.");
  if (err instanceof Anthropic.APIError)
    return new ClaudeError(502, `Claude couldn't answer (${err.status ?? 'error'}). Try again.`);
  return err;
}

export function createAnthropicClient({ apiKey, model }: { apiKey: string; model?: string }) {
  return claudeClient(new Anthropic({ apiKey }), model || DEFAULT_MODEL);
}

/** The narrow client over an SDK client (the real one, or a test's stand-in). */
export function claudeClient(sdk: AnthropicSdk, model = DEFAULT_MODEL): IClaudeClient {
  return {
    async reply({ system, tools, messages }) {
      try {
        return (await sdk.beta.messages.create({
          model,
          max_tokens: 16000,
          system,
          tools,
          messages,
          thinking: { type: 'adaptive' },
          output_config: { effort: 'medium' },
          cache_control: { type: 'ephemeral' },
          // If the model declines, let the API retry on a fallback model in the same call.
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        })) as Awaited<ReturnType<IClaudeClient['reply']>>;
      } catch (err) {
        throw toClaudeError(err);
      }
    },
  };
}
