import express from 'express';
import type { IFundService } from '../domains/funds/interfaces/fund-service.ts';

// Sinking funds.
export default function fundsRoutes({ fundService, today }: { fundService: IFundService; today: () => string }) {
  const router = express.Router();

  router.get('/funds', (req, res) => res.json(fundService.getFundPlan(today())));

  router.post('/funds', async (req, res) => {
    const id = fundService.createFund(req.body || {});
    res.status(201).json({ id, ...fundService.getFundPlan(today()) });
  });

  router.put('/funds/:id', async (req, res) => {
    fundService.updateFund(req.params.id, req.body || {});
    res.json(fundService.getFundPlan(today()));
  });

  router.delete('/funds/:id', async (req, res) => {
    res.json({ deleted: fundService.deleteFund(req.params.id) });
  });

  router.get('/funds/:id/activity', async (req, res) => res.json(fundService.getFundActivity(req.params.id)));

  // Put money in (amount > 0) or take it out (amount < 0) by hand.
  router.post('/funds/:id/contributions', async (req, res) => {
    const id = fundService.addFundContribution(req.params.id, req.body || {}, today());
    res.status(201).json({ id, ...fundService.getFundPlan(today()) });
  });

  router.delete('/fund-contributions/:id', async (req, res) => {
    fundService.deleteFundContribution(req.params.id);
    res.json(fundService.getFundPlan(today()));
  });

  return router;
}
