import express from 'express';
import {
  fundPlan,
  createFund,
  updateFund,
  deleteFund,
  addContribution,
  deleteContribution,
  fundActivity,
} from '../domains/funds/funds.ts';

// Sinking funds.
export default function fundsRoutes({ data, today }) {
  const router = express.Router();

  router.get('/funds', (req, res) => res.json(fundPlan(data, today())));

  router.post('/funds', async (req, res) => {
    const id = createFund(data, req.body || {});
    res.status(201).json({ id, ...fundPlan(data, today()) });
  });

  router.put('/funds/:id', async (req, res) => {
    updateFund(data, req.params.id, req.body || {});
    res.json(fundPlan(data, today()));
  });

  router.delete('/funds/:id', async (req, res) => {
    res.json({ deleted: deleteFund(data, req.params.id) });
  });

  router.get('/funds/:id/activity', async (req, res) => res.json(fundActivity(data, req.params.id)));

  // Put money in (amount > 0) or take it out (amount < 0) by hand.
  router.post('/funds/:id/contributions', async (req, res) => {
    const id = addContribution(data, req.params.id, req.body || {}, today());
    res.status(201).json({ id, ...fundPlan(data, today()) });
  });

  router.delete('/fund-contributions/:id', async (req, res) => {
    deleteContribution(data, req.params.id);
    res.json(fundPlan(data, today()));
  });

  return router;
}
