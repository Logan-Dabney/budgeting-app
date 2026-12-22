import express from 'express';
import { PLAN_DEFAULTS as RETIREMENT_DEFAULTS } from '../domains/planning/retirement-service.ts';
import type { IRetirementService } from '../domains/planning/interfaces/retirement-service.ts';
import type { IReadonlyTrendService } from '../domains/insights/interfaces/trend-service.ts';
import type { IReadonlyDateService } from '../domains/dates/interfaces/date-service.ts';

// The retirement projection and spending trends.
export default function planningRoutes({
  retirementService,
  trendService,
  dateService,
}: {
  retirementService: IRetirementService;
  trendService: IReadonlyTrendService;
  dateService: IReadonlyDateService;
}) {
  const router = express.Router();

  // Your saved plan and the projection. Pass any plan field in the query to
  // try other numbers without saving them.
  router.get('/retirement', async (req, res) => {
    const overrides = Object.fromEntries(
      Object.keys(RETIREMENT_DEFAULTS)
        .filter((k) => req.query[k] !== undefined)
        .map((k) => [k, req.query[k]]),
    );
    res.json(
      retirementService.getRetirementSummary(dateService.getToday(), Object.keys(overrides).length ? overrides : null),
    );
  });

  router.put('/retirement/plan', async (req, res) => {
    retirementService.saveRetirementPlan(req.body || {});
    res.json(retirementService.getRetirementSummary(dateService.getToday()));
  });

  // ---- Spending trends ----------------------------------------------------------

  router.get('/trends', async (req, res) => {
    const months = Math.min(Math.max(Number(req.query.months) || 6, 3), 12);
    res.json(trendService.getSpendingTrends(dateService.getToday(), { months }));
  });

  return router;
}
