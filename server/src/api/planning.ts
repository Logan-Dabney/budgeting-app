import express from 'express';
import type { Data } from '../db/index.ts';
import { spendingTrends } from '../domains/insights/trends.ts';
import {
  retirementSummary,
  saveRetirementPlan,
  PLAN_DEFAULTS as RETIREMENT_DEFAULTS,
} from '../domains/planning/retirement.ts';

// The retirement projection and spending trends.
export default function planningRoutes({ data, today }: { data: Data; today: () => string }) {
  const router = express.Router();

  // Your saved plan and the projection. Pass any plan field in the query to
  // try other numbers without saving them.
  router.get('/retirement', async (req, res) => {
    const overrides = Object.fromEntries(
      Object.keys(RETIREMENT_DEFAULTS)
        .filter((k) => req.query[k] !== undefined)
        .map((k) => [k, req.query[k]]),
    );
    res.json(retirementSummary(data, today(), Object.keys(overrides).length ? overrides : null));
  });

  router.put('/retirement/plan', async (req, res) => {
    saveRetirementPlan(data, req.body || {});
    res.json(retirementSummary(data, today()));
  });

  // ---- Spending trends ----------------------------------------------------------

  router.get('/trends', async (req, res) => {
    const months = Math.min(Math.max(Number(req.query.months) || 6, 3), 12);
    res.json(spendingTrends(data, today(), { months }));
  });

  return router;
}
