import express from 'express';
import { guardIds } from './middleware/access.ts';
import { getSignedInPerson } from './middleware/auth.ts';
import type { ISharedCostService } from '../domains/household/interfaces/shared-cost-service.ts';
import type { IReadonlyDateService } from '../domains/dates/interfaces/date-service.ts';
import type { IReadonlyAccessService } from '../domains/household/interfaces/access-service.ts';

// Who owes whom between the people who share the app. Each answer is from the side of who asks.
export default function sharedRoutes({
  accessService,
  sharedCostService,
  dateService,
}: {
  accessService: IReadonlyAccessService;
  sharedCostService: ISharedCostService;
  dateService: IReadonlyDateService;
}) {
  const router = express.Router();
  guardIds(router, accessService);

  router.get('/shared', (req, res) => res.json(sharedCostService.getBalances(getSignedInPerson(res).id)));
  router.get('/shared/:personId', (req, res) =>
    res.json(sharedCostService.getEntries(getSignedInPerson(res).id, req.params.personId)),
  );

  // { person_id, percent } or { person_id, amount }; { person_id: null } stops sharing it.
  router.put('/transactions/:transactionId/share', (req, res) =>
    res.json(sharedCostService.setShare(req.params.transactionId, getSignedInPerson(res).id, req.body)),
  );

  // { percent }: how much of it they pay when you split something the usual way.
  router.put('/shared/:personId/split', (req, res) => {
    sharedCostService.setUsualSplit(getSignedInPerson(res).id, req.params.personId, req.body?.percent);
    res.json({ percent: req.body.percent });
  });

  // { from_id, amount?, paid_on? }: a record that whoever owes paid. No money moves.
  router.post('/shared/:personId/payments', (req, res) => {
    const me = getSignedInPerson(res).id;
    res
      .status(201)
      .json({ id: sharedCostService.addPayment(me, req.params.personId, req.body, dateService.getToday()) });
  });
  router.delete('/shared/payments/:id', (req, res) => {
    const payment = sharedCostService.deletePayment(getSignedInPerson(res).id, req.params.id);
    res.json({ removed: Number(req.params.id), payment });
  });
  // Undo of that: { from_id, to_id, amount, paid_on }.
  router.post('/shared/payments/restore', (req, res) => {
    const me = getSignedInPerson(res).id;
    res.status(201).json({ id: sharedCostService.restorePayment(me, req.body, dateService.getToday()) });
  });

  // Stops sharing a charge, also one that is gone from the app.
  router.delete('/shared/costs/:id', (req, res) => {
    const before = sharedCostService.deleteSharedCost(getSignedInPerson(res).id, req.params.id);
    res.json({ removed: Number(req.params.id), before });
  });

  return router;
}
