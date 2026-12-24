import express from 'express';
import { getSignedInPerson } from './middleware/auth.ts';
import type { ISharedCostService } from '../domains/household/interfaces/shared-cost-service.ts';
import type { IReadonlyDateService } from '../domains/dates/interfaces/date-service.ts';

// Who owes whom between the people who share the app. Each answer is from the side of who asks.
export default function sharedRoutes({
  sharedCostService,
  dateService,
}: {
  sharedCostService: ISharedCostService;
  dateService: IReadonlyDateService;
}) {
  const router = express.Router();

  router.get('/shared', (req, res) => res.json(sharedCostService.getBalances(getSignedInPerson(res).id)));
  router.get('/shared/:personId', (req, res) =>
    res.json(sharedCostService.getEntries(getSignedInPerson(res).id, req.params.personId)),
  );

  // { person_id, percent } or { person_id, amount }; { person_id: null } stops sharing it.
  router.put('/transactions/:id/share', (req, res) =>
    res.json({ share: sharedCostService.setShare(req.params.id, getSignedInPerson(res).id, req.body) }),
  );

  // { percent }: how much of it they pay when you split something the usual way.
  router.put('/shared/:personId/split', (req, res) => {
    sharedCostService.setUsualSplit(getSignedInPerson(res).id, req.params.personId, req.body?.percent);
    res.json({ percent: req.body.percent });
  });

  // { amount?, paid_on? }: a record that whoever owes paid. No money moves.
  router.post('/shared/:personId/payments', (req, res) => {
    sharedCostService.addPayment(getSignedInPerson(res).id, req.params.personId, req.body, dateService.getToday());
    res.status(201).json({ saved: true });
  });
  router.delete('/shared/payments/:id', (req, res) => {
    sharedCostService.deletePayment(getSignedInPerson(res).id, req.params.id);
    res.json({ removed: Number(req.params.id) });
  });

  // Stops sharing a charge, also one that is gone from the app.
  router.delete('/shared/costs/:id', (req, res) => {
    sharedCostService.deleteSharedCost(getSignedInPerson(res).id, req.params.id);
    res.json({ removed: Number(req.params.id) });
  });

  return router;
}
