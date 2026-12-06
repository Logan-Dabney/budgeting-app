import express from 'express';
import { monthSummary, suggestAllocations, applyAllocations, undoAllocations } from '../domains/budget/budget.ts';
import { listGoals, createGoal, updateGoal, deleteGoal } from '../domains/funds/goals.ts';

// Monthly budgets, month-end leftovers and goals.
export default function budgetsRoutes({ data, today, monthParam }) {
  const router = express.Router();

  router.get('/summary', async (req, res) => res.json(monthSummary(data, monthParam(req))));

  router.put('/budgets/:month/:categoryId', async (req, res) => {
    const month = monthParam(req);
    const amount = Number(req.body?.amount);
    if (!(amount >= 0)) return res.status(400).json({ error: 'amount must be 0 or more' });
    data.categories.monthBudgets.set(month, Number(req.params.categoryId), amount);
    res.json(monthSummary(data, month));
  });

  router.get('/months/:month/suggestions', async (req, res) => {
    res.json(suggestAllocations(data, monthParam(req), { today: today() }));
  });

  router.post('/months/:month/apply', async (req, res) => {
    const allocations = req.body?.allocations;
    if (!Array.isArray(allocations)) return res.status(400).json({ error: 'allocations must be a list' });
    res.json({ applied: applyAllocations(data, monthParam(req), allocations) });
  });

  router.delete('/months/:month/apply', async (req, res) => {
    undoAllocations(data, monthParam(req));
    res.json({ undone: true });
  });

  // Each goal with how much it needs per month to hit its date.
  router.get('/goals', (req, res) => res.json(listGoals(data, today().slice(0, 7))));
  router.post('/goals', (req, res) => res.status(201).json(createGoal(data, req.body || {})));
  router.put('/goals/:id', (req, res) => res.json(updateGoal(data, req.params.id, req.body || {})));
  router.delete('/goals/:id', (req, res) => res.json({ deleted: deleteGoal(data, req.params.id) }));

  return router;
}
