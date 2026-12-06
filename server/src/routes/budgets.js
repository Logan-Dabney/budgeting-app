import express from 'express';
import { monthSummary, suggestAllocations, applyAllocations, undoAllocations } from '../budget.js';
import { listGoals, createGoal, updateGoal, deleteGoal } from '../goals.js';

// Monthly budgets, month-end leftovers and goals.
export default function budgetsRoutes({ db, today, monthParam }) {
  const router = express.Router();

  router.get('/summary', async (req, res) => res.json(monthSummary(db, monthParam(req))));

  router.put('/budgets/:month/:categoryId', async (req, res) => {
    const month = monthParam(req);
    const amount = Number(req.body?.amount);
    if (!(amount >= 0)) return res.status(400).json({ error: 'amount must be 0 or more' });
    db.prepare(
      `INSERT INTO month_budgets (month, category_id, amount) VALUES (?, ?, ?)
      ON CONFLICT(month, category_id) DO UPDATE SET amount = excluded.amount`,
    ).run(month, Number(req.params.categoryId), amount);
    res.json(monthSummary(db, month));
  });

  router.get('/months/:month/suggestions', async (req, res) => {
    res.json(suggestAllocations(db, monthParam(req), { today: today() }));
  });

  router.post('/months/:month/apply', async (req, res) => {
    const allocations = req.body?.allocations;
    if (!Array.isArray(allocations)) return res.status(400).json({ error: 'allocations must be a list' });
    res.json({ applied: applyAllocations(db, monthParam(req), allocations) });
  });

  router.delete('/months/:month/apply', async (req, res) => {
    undoAllocations(db, monthParam(req));
    res.json({ undone: true });
  });

  // Each goal with how much it needs per month to hit its date.
  router.get('/goals', (req, res) => res.json(listGoals(db, today().slice(0, 7))));
  router.post('/goals', (req, res) => res.status(201).json(createGoal(db, req.body || {})));
  router.put('/goals/:id', (req, res) => res.json(updateGoal(db, req.params.id, req.body || {})));
  router.delete('/goals/:id', (req, res) => res.json({ deleted: deleteGoal(db, req.params.id) }));

  return router;
}
