import express from 'express';
import type { IBudgetService } from '../domains/budget/interfaces/budget-service.ts';
import type { IAllocationService } from '../domains/budget/interfaces/allocation-service.ts';
import type { IGoalService } from '../domains/funds/interfaces/goal-service.ts';

// Monthly budgets, month-end leftovers and goals.
export default function budgetsRoutes({
  budget,
  allocations: monthEnd,
  goals,
  today,
  monthParam,
}: {
  budget: IBudgetService;
  allocations: IAllocationService;
  goals: IGoalService;
  today: () => string;
  monthParam: (req: express.Request) => string;
}) {
  const router = express.Router();

  router.get('/summary', async (req, res) => res.json(budget.getMonthSummary(monthParam(req))));

  router.put('/budgets/:month/:categoryId', async (req, res) => {
    const month = monthParam(req);
    const amount = Number(req.body?.amount);
    if (!(amount >= 0)) return res.status(400).json({ error: 'amount must be 0 or more' });
    res.json(budget.setMonthBudget(month, req.params.categoryId, amount));
  });

  router.get('/months/:month/suggestions', async (req, res) => {
    res.json(monthEnd.suggestAllocations(monthParam(req), { today: today() }));
  });

  router.post('/months/:month/apply', async (req, res) => {
    const allocations = req.body?.allocations;
    if (!Array.isArray(allocations)) return res.status(400).json({ error: 'allocations must be a list' });
    res.json({ applied: monthEnd.applyAllocations(monthParam(req), allocations) });
  });

  router.delete('/months/:month/apply', async (req, res) => {
    monthEnd.undoAllocations(monthParam(req));
    res.json({ undone: true });
  });

  // Each goal with how much it needs per month to hit its date.
  router.get('/goals', (req, res) => res.json(goals.getGoals(today().slice(0, 7))));
  router.post('/goals', (req, res) => res.status(201).json(goals.createGoal(req.body || {})));
  router.put('/goals/:id', (req, res) => res.json(goals.updateGoal(req.params.id, req.body || {})));
  router.delete('/goals/:id', (req, res) => res.json({ deleted: goals.deleteGoal(req.params.id) }));

  return router;
}
