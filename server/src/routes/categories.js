import express from 'express';
import {
  categorizeAll,
  saveRule,
  rulesWithCounts,
  previewRule,
  ruleSuggestions,
  ruleFields,
  updateRule,
  releaseHandPicked,
  listCategories,
  createCategory,
  updateCategory,
  deleteCategory,
} from '../categories.js';
import { transaction } from '../db/index.ts';

// Categories and auto-rules.
export default function categoriesRoutes({ db, today }) {
  const router = express.Router();

  router.get('/categories', (req, res) => res.json(listCategories(db)));
  router.post('/categories', (req, res) => res.status(201).json(createCategory(db, req.body || {})));
  router.put('/categories/:id', (req, res) => res.json(updateCategory(db, req.params.id, req.body || {})));
  router.delete('/categories/:id', (req, res) => res.json({ deleted: deleteCategory(db, req.params.id) }));

  // Rules, newest first, with how many transactions each one sorts.
  router.get('/rules', (req, res) => res.json(rulesWithCounts(db)));

  // Merchants you keep moving by hand: offered as rules.
  router.get('/rules/suggestions', (req, res) => res.json(ruleSuggestions(db)));

  router.get('/rules/preview', (req, res) => res.json(previewRule(db, req.query, today())));

  const checkRule = (f) => {
    if (!f.pattern || !f.category_id) return 'pattern and category_id are required';
    if (!db.prepare('SELECT 1 FROM categories WHERE id = ?').get(f.category_id)) return 'Unknown category';
    if (f.min_amount != null && f.max_amount != null && f.min_amount > f.max_amount)
      return 'The smallest amount is bigger than the largest';
    if (f.fund_id != null && !db.prepare('SELECT 1 FROM funds WHERE id = ?').get(f.fund_id)) return 'Unknown fund';
    return null;
  };

  // include_by_hand: also re-sort past transactions you categorized yourself
  // that this rule catches.
  const afterRuleSaved = (id, body) => {
    const rule = db.prepare('SELECT * FROM rules WHERE id = ?').get(id);
    const released = body?.include_by_hand ? releaseHandPicked(db, rule) : 0;
    return { id, recategorized: categorizeAll(db), released };
  };

  router.post('/rules', async (req, res) => {
    const f = ruleFields(req.body, {}, today());
    const problem = checkRule(f);
    if (problem) return res.status(400).json({ error: problem });
    res.status(201).json(transaction(db, () => afterRuleSaved(saveRule(db, f), req.body)));
  });

  router.put('/rules/:id', async (req, res) => {
    const rule = db.prepare('SELECT * FROM rules WHERE id = ?').get(Number(req.params.id));
    if (!rule) return res.status(404).json({ error: 'Not found' });
    const f = ruleFields(req.body, rule, today());
    const problem = checkRule(f);
    if (problem) return res.status(400).json({ error: problem });
    res.json(
      transaction(db, () => {
        updateRule(db, rule.id, f);
        return afterRuleSaved(rule.id, req.body);
      }),
    );
  });

  router.delete('/rules/:id', async (req, res) => {
    res.json(
      transaction(db, () => {
        db.prepare('DELETE FROM rules WHERE id = ?').run(Number(req.params.id));
        return { recategorized: categorizeAll(db) };
      }),
    );
  });

  return router;
}
