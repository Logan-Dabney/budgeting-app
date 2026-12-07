import express from 'express';
import type { Data } from '../db/index.ts';
import type { createAsk } from '../domains/ask/ask.ts';
import { friendlyAskError } from '../domains/ask/ask.ts';
import { createAskLimiter } from '../domains/ask/limits.ts';

// "Ask your budget": questions answered by Claude (see domains/ask/ask.ts), with a cap on how many.
export default function askRoutes({
  data,
  config,
  ask,
  now,
  today,
}: {
  data: Data;
  config;
  ask: ReturnType<typeof createAsk> | null;
  now: () => Date;
  today: () => string;
}) {
  const router = express.Router();

  const askLimiter = createAskLimiter(config.askLimits, () => now().getTime());
  router.get('/ask', (req, res) => res.json({ enabled: Boolean(ask) }));

  router.post('/ask', async (req, res) => {
    if (!ask) {
      return res.status(503).json({
        error: 'Asking questions needs an Anthropic API key. Add ANTHROPIC_API_KEY to the server .env and restart it.',
      });
    }
    const question = String(req.body?.question ?? '').trim();
    if (!question) return res.status(400).json({ error: 'Type a question first' });
    if (question.length > 2000) return res.status(400).json({ error: 'That question is too long' });
    const limited = askLimiter.take();
    if (limited) {
      res.set('Retry-After', String(limited.retryAfter));
      return res.status(429).json({ error: limited.message });
    }
    const history = Array.isArray(req.body?.history) ? req.body.history : [];
    try {
      res.json(await ask(data, today(), question, history));
    } catch (err) {
      const friendly = friendlyAskError(err);
      // Log the kind of failure only, never request contents (they hold your financial data).
      console.error('Ask failed:', friendly?.message ?? err.message);
      res.status(friendly?.status ?? 500).json({ error: friendly?.message ?? 'Something went wrong answering that.' });
    }
  });

  return router;
}
