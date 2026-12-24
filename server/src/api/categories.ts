import express from 'express';
import { guardIds } from './middleware/access.ts';
import type { ICategoryService } from '../domains/transactions/interfaces/category-service.ts';
import type { IRuleService } from '../domains/transactions/interfaces/rule-service.ts';
import type { IReadonlyCategoryStore } from '../db/interfaces/category-store.ts';
import type { IReadonlyDateService } from '../domains/dates/interfaces/date-service.ts';
import type { IReadonlyAccessService } from '../domains/household/interfaces/access-service.ts';

// Categories and auto-rules.
export default function categoriesRoutes({
  accessService,
  categoryService,
  ruleService,
  readonlyCategoryStore,
  dateService,
}: {
  accessService: IReadonlyAccessService;
  categoryService: ICategoryService;
  ruleService: IRuleService;
  readonlyCategoryStore: IReadonlyCategoryStore;
  dateService: IReadonlyDateService;
}) {
  const router = express.Router();
  guardIds(router, accessService);

  router.get('/categories', (req, res) => res.json(readonlyCategoryStore.getCategoriesInDisplayOrder()));
  router.post('/categories', (req, res) => res.status(201).json(categoryService.createCategory(req.body || {})));
  // A new usual budget applies from this month on.
  router.put('/categories/:id', (req, res) =>
    res.json(
      categoryService.updateCategory(req.params.id, req.body || {}, { budgetFrom: dateService.getCurrentMonth() }),
    ),
  );
  router.delete('/categories/:id', (req, res) => res.json({ deleted: categoryService.deleteCategory(req.params.id) }));

  // Rules, newest first, with how many transactions each one sorts.
  router.get('/rules', (req, res) => res.json(ruleService.getRulesWithCounts()));

  // Merchants you keep moving by hand: offered as rules.
  router.get('/rules/suggestions', (req, res) => res.json(ruleService.getRuleSuggestions()));

  router.get('/rules/preview', (req, res) => res.json(ruleService.previewRule(req.query, dateService.getToday())));

  // include_by_hand: also re-sort past transactions you categorized yourself that the rule catches.
  router.post('/rules', async (req, res) => {
    res.status(201).json(ruleService.addRule(req.body, dateService.getToday()));
  });

  router.put('/rules/:id', async (req, res) => {
    res.json(ruleService.changeRule(req.params.id, req.body, dateService.getToday()));
  });

  // The rule that sorted one transaction into its category (null: no rule did).
  router.get('/transactions/:transactionId/rule', (req, res) =>
    res.json(ruleService.getCategoryRuleForTransaction(req.params.transactionId)),
  );

  // Undo of a transaction sheet Save that made or changed this rule; previous is the
  // rule as the Save reported it before (null: the Save made this one).
  router.post('/rules/:id/undo', async (req, res) => {
    res.json(ruleService.undoRuleChange(req.params.id, req.body?.previous ?? null));
  });

  router.delete('/rules/:id', async (req, res) => {
    res.json(ruleService.deleteRule(req.params.id));
  });

  return router;
}
