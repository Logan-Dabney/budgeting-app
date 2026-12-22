import express from 'express';
import type { IFundService } from '../domains/funds/interfaces/fund-service.ts';
import type { IReadonlyDateService } from '../domains/dates/interfaces/date-service.ts';

// Sinking funds.
export default function fundsRoutes({
  fundService,
  dateService,
}: {
  fundService: IFundService;
  dateService: IReadonlyDateService;
}) {
  const router = express.Router();

  router.get('/funds', (req, res) => res.json(fundService.getFundPlan(dateService.getToday())));

  router.post('/funds', async (req, res) => {
    const id = fundService.createFund(req.body || {});
    res.status(201).json({ id, ...fundService.getFundPlan(dateService.getToday()) });
  });

  router.put('/funds/:id', async (req, res) => {
    fundService.updateFund(req.params.id, req.body || {});
    res.json(fundService.getFundPlan(dateService.getToday()));
  });

  router.delete('/funds/:id', async (req, res) => {
    res.json({ deleted: fundService.deleteFund(req.params.id) });
  });

  router.get('/funds/:id/activity', async (req, res) => res.json(fundService.getFundActivity(req.params.id)));

  // Put money in (amount > 0) or take it out (amount < 0) by hand.
  router.post('/funds/:id/contributions', async (req, res) => {
    const id = fundService.addFundContribution(req.params.id, req.body || {}, dateService.getToday());
    res.status(201).json({ id, ...fundService.getFundPlan(dateService.getToday()) });
  });

  router.delete('/fund-contributions/:id', async (req, res) => {
    fundService.deleteFundContribution(req.params.id);
    res.json(fundService.getFundPlan(dateService.getToday()));
  });

  return router;
}
