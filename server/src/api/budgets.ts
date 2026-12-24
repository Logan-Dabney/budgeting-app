import express from 'express';
import type { IBudgetService } from '../domains/budget/interfaces/budget-service.ts';
import type { IAllocationService } from '../domains/budget/interfaces/allocation-service.ts';
import type { IGoalService } from '../domains/funds/interfaces/goal-service.ts';
import { MAX_SUGGESTED_BUDGET_MONTHS, SUGGESTED_BUDGET_MONTHS } from '../config/constants.ts';
import type { IReadonlyDateService } from '../domains/dates/interfaces/date-service.ts';

// Monthly budgets, month-end leftovers and goals.
export default function budgetsRoutes({
  budgetService,
  allocationService,
  goalService,
  dateService,
}: {
  budgetService: IBudgetService;
  allocationService: IAllocationService;
  goalService: IGoalService;
  dateService: IReadonlyDateService;
}) {
  const router = express.Router();

  // Today's month also gets `projected`: where it's heading (the Budget screen's on-track line).
  router.get('/summary', async (req, res) =>
    res.json(
      budgetService.getMonthSummary(dateService.parseMonthParam(req.query.month), { today: dateService.getToday() }),
    ),
  );

  // ?months=3: each expense category's average spending over that many full months, as a budget.
  router.get('/budgets/suggested', async (req, res) => {
    const months = Math.min(
      Math.max(Math.floor(Number(req.query.months)) || SUGGESTED_BUDGET_MONTHS, 1),
      MAX_SUGGESTED_BUDGET_MONTHS,
    );
    res.json(budgetService.getSuggestedBudgets(dateService.getToday(), months));
  });

  // { budgets: [{ category_id, amount }] }: each category's budget from this month on (400 for any other month).
  router.put('/budgets/:month', async (req, res) => {
    res.json(
      budgetService.setEveryMonthBudgets(dateService.parseMonthParam(req.params.month), req.body?.budgets, {
        today: dateService.getToday(),
      }),
    );
  });

  router.put('/budgets/:month/:categoryId', async (req, res) => {
    const month = dateService.parseMonthParam(req.params.month);
    const amount = Number(req.body?.amount);
    if (!(amount >= 0)) return res.status(400).json({ error: 'amount must be 0 or more' });
    res.json(budgetService.setMonthBudget(month, req.params.categoryId, amount));
  });

  router.get('/months/:month/suggestions', async (req, res) => {
    res.json(
      allocationService.suggestAllocations(dateService.parseMonthParam(req.params.month), {
        today: dateService.getToday(),
      }),
    );
  });

  // The debt month end aims leftover at under the saved plan, and the debts it leaves out (the Debt screen).
  router.get('/month-end-debt', async (req, res) => {
    res.json(allocationService.getMonthEndDebt(dateService.getToday()));
  });

  router.post('/months/:month/apply', async (req, res) => {
    const allocations = req.body?.allocations;
    if (!Array.isArray(allocations)) return res.status(400).json({ error: 'allocations must be a list' });
    res.json({
      applied: allocationService.applyAllocations(dateService.parseMonthParam(req.params.month), allocations, {
        today: dateService.getToday(),
      }),
    });
  });

  router.delete('/months/:month/apply', async (req, res) => {
    allocationService.undoAllocations(dateService.parseMonthParam(req.params.month), { today: dateService.getToday() });
    res.json({ undone: true });
  });

  // Each goal with how much it needs per month to hit its date.
  router.get('/goals', (req, res) => res.json(goalService.getGoals(dateService.getCurrentMonth())));
  router.post('/goals', (req, res) => res.status(201).json(goalService.createGoal(req.body || {})));
  router.put('/goals/:id', (req, res) => res.json(goalService.updateGoal(req.params.id, req.body || {})));
  router.delete('/goals/:id', (req, res) => res.json({ deleted: goalService.deleteGoal(req.params.id) }));

  return router;
}
