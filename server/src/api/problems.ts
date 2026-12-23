import express from 'express';
import { requireOwner } from './middleware/auth.ts';
import type { IReadonlyLogService } from '../domains/logging/interfaces/log-service.ts';
import type { RecentProblems } from '../../../shared/types/problems.ts';

// Recent errors and warnings from the server's log, for Settings.
export default function problemsRoutes({
  readonlyLogService,
  config,
}: {
  readonlyLogService: IReadonlyLogService;
  config: { demo?: boolean };
}) {
  const router = express.Router();

  router.get('/problems', requireOwner, (req, res) => {
    // Demo mode's passcode is public, so anyone could read them there.
    const answer: RecentProblems = { problems: config.demo ? [] : readonlyLogService.getRecentProblems() };
    res.json(answer);
  });

  return router;
}
