import express from 'express';
import { ASK_IS_OFF, friendlyAskError } from '../domains/ask/ask-service.ts';
import { createAskLimiter } from '../domains/ask/limits.ts';
import { errorMessage } from '../utils/http-errors.ts';
import type { ILogService } from '../domains/logging/interfaces/log-service.ts';
import type { IReadonlyAskService } from '../domains/ask/interfaces/ask-service.ts';

// "Ask your budget": questions answered by Claude (see domains/ask/ask-service.ts), with a cap on how many.
export default function askRoutes({
  askService,
  logService,
  getConfig,
  now,
  today,
}: {
  askService: IReadonlyAskService;
  logService: ILogService;
  getConfig: () => { askLimits?: { perHour?: number; perDay?: number } };
  now: () => Date;
  today: () => string;
}) {
  const router = express.Router();

  const askLimiter = createAskLimiter(
    () => getConfig().askLimits,
    () => now().getTime(),
  );
  router.get('/ask', (req, res) => res.json({ enabled: askService.hasClaudeClient() }));

  router.post('/ask', async (req, res) => {
    if (!askService.hasClaudeClient()) return res.status(503).json({ error: ASK_IS_OFF });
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
      res.json(await askService.askQuestion(today(), question, history));
    } catch (err) {
      const friendly = friendlyAskError(err);
      // Log the kind of failure only, never request contents (they hold your financial data).
      logService.logError(`Ask failed: ${friendly?.message ?? errorMessage(err)}`);
      res.status(friendly?.status ?? 500).json({ error: friendly?.message ?? 'Something went wrong answering that.' });
    }
  });

  return router;
}
