import express from 'express';
import type { ICategoryService } from '../domains/transactions/interfaces/category-service.ts';
import type { IRuleService } from '../domains/transactions/interfaces/rule-service.ts';
import type { IReadonlyCategoryStore } from '../db/interfaces/category-store.ts';

// Categories and auto-rules.
export default function categoriesRoutes({
  categories,
  rules,
  stores,
  today,
}: {
  categories: ICategoryService;
  rules: IRuleService;
  stores: { categories: IReadonlyCategoryStore };
  today: () => string;
}) {
  const router = express.Router();

  router.get('/categories', (req, res) => res.json(stores.categories.getCategoriesInDisplayOrder()));
  router.post('/categories', (req, res) => res.status(201).json(categories.createCategory(req.body || {})));
  router.put('/categories/:id', (req, res) => res.json(categories.updateCategory(req.params.id, req.body || {})));
  router.delete('/categories/:id', (req, res) => res.json({ deleted: categories.deleteCategory(req.params.id) }));

  // Rules, newest first, with how many transactions each one sorts.
  router.get('/rules', (req, res) => res.json(rules.getRulesWithCounts()));

  // Merchants you keep moving by hand: offered as rules.
  router.get('/rules/suggestions', (req, res) => res.json(rules.getRuleSuggestions()));

  router.get('/rules/preview', (req, res) => res.json(rules.previewRule(req.query, today())));

  // include_by_hand: also re-sort past transactions you categorized yourself that the rule catches.
  router.post('/rules', async (req, res) => {
    res.status(201).json(rules.addRule(req.body, today()));
  });

  router.put('/rules/:id', async (req, res) => {
    res.json(rules.changeRule(req.params.id, req.body, today()));
  });

  router.delete('/rules/:id', async (req, res) => {
    res.json(rules.deleteRule(req.params.id));
  });

  return router;
}
