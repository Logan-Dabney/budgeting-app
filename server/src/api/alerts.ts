import express from 'express';
import { getSignedInPerson } from './middleware/auth.ts';
import { badRequest } from '../utils/http-errors.ts';
import type { IAlertService } from '../domains/alerts/interfaces/alert-service.ts';
import type { IPushService } from '../domains/alerts/interfaces/push-service.ts';
import type { IReadonlyDateService } from '../domains/dates/interfaces/date-service.ts';

// Alerts and web push.
export default function alertsRoutes({
  alertService,
  pushService,
  dateService,
}: {
  alertService: IAlertService;
  pushService: IPushService;
  dateService: IReadonlyDateService;
}) {
  const router = express.Router();

  router.get('/alerts', (req, res) =>
    res.json(alertService.getAlertInbox(getSignedInPerson(res).role, req.query.limit)),
  );

  router.post('/alerts/read', (req, res) => {
    alertService.markAllAlertsRead(getSignedInPerson(res).role);
    res.json({ ok: true });
  });

  // Re-check alerts now (they also run after every sync).
  router.post('/alerts/check', async (req, res) => res.json(await alertService.checkAlertsNow(dateService.getToday())));

  router.get('/push/key', (req, res) => res.json({ publicKey: pushService.getVapidPublicKey() }));

  router.post('/push/subscribe', (req, res) => {
    pushService.subscribePush(getSignedInPerson(res).id, req.body?.subscription);
    res.json({ subscribed: true });
  });

  router.post('/push/unsubscribe', (req, res) => {
    const endpoint: unknown = req.body?.endpoint;
    if (endpoint != null && typeof endpoint !== 'string') throw badRequest('endpoint must be text');
    pushService.unsubscribePush(getSignedInPerson(res).id, endpoint);
    res.json({ subscribed: false });
  });

  router.post('/push/test', async (req, res) =>
    res.json(await pushService.sendTestNotification(getSignedInPerson(res).id)),
  );

  return router;
}
