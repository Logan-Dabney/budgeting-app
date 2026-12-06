import express from 'express';
import {
  rulesWithCounts,
  previewRule,
  ruleSuggestions,
  addRule,
  changeRule,
  removeRule,
  listCategories,
  createCategory,
  updateCategory,
  deleteCategory,
} from '../domains/transactions/categorize.ts';

// Categories and auto-rules.
export default function categoriesRoutes({ data, today }) {
  const router = express.Router();

  router.get('/categories', (req, res) => res.json(listCategories(data)));
  router.post('/categories', (req, res) => res.status(201).json(createCategory(data, req.body || {})));
  router.put('/categories/:id', (req, res) => res.json(updateCategory(data, req.params.id, req.body || {})));
  router.delete('/categories/:id', (req, res) => res.json({ deleted: deleteCategory(data, req.params.id) }));

  // Rules, newest first, with how many transactions each one sorts.
  router.get('/rules', (req, res) => res.json(rulesWithCounts(data)));

  // Merchants you keep moving by hand: offered as rules.
  router.get('/rules/suggestions', (req, res) => res.json(ruleSuggestions(data)));

  router.get('/rules/preview', (req, res) => res.json(previewRule(data, req.query, today())));

  // include_by_hand: also re-sort past transactions you categorized yourself that the rule catches.
  router.post('/rules', async (req, res) => {
    res.status(201).json(addRule(data, req.body, today()));
  });

  router.put('/rules/:id', async (req, res) => {
    res.json(changeRule(data, req.params.id, req.body, today()));
  });

  router.delete('/rules/:id', async (req, res) => {
    res.json(removeRule(data, req.params.id));
  });

  return router;
}
