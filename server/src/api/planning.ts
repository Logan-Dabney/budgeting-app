import express from 'express';
import { spendingTrends } from '../domains/insights/trends.ts';
import {
  retirementSummary,
  savePlan as saveRetirementPlan,
  PLAN_DEFAULTS as RETIREMENT_DEFAULTS,
} from '../domains/planning/retirement.ts';

// The retirement projection and spending trends.
export default function planningRoutes({ db, today }) {
  const router = express.Router();

  // Your saved plan and the projection. Pass any plan field in the query to
  // try other numbers without saving them.
  router.get('/retirement', async (req, res) => {
    const overrides = Object.fromEntries(
      Object.keys(RETIREMENT_DEFAULTS)
        .filter((k) => req.query[k] !== undefined)
        .map((k) => [k, req.query[k]]),
    );
    res.json(retirementSummary(db, today(), Object.keys(overrides).length ? overrides : null));
  });

  router.put('/retirement/plan', async (req, res) => {
    saveRetirementPlan(db, req.body || {});
    res.json(retirementSummary(db, today()));
  });

  // ---- Spending trends ----------------------------------------------------------

  router.get('/trends', async (req, res) => {
    const months = Math.min(Math.max(Number(req.query.months) || 6, 3), 12);
    res.json(spendingTrends(db, today(), { months }));
  });

  return router;
}
