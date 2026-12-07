import express from 'express';
import type { IAlertService } from '../domains/alerts/interfaces/alert-service.ts';
import type { IPushService } from '../domains/alerts/interfaces/push-service.ts';

// Alerts and web push.
export default function alertsRoutes({
  alerts,
  push,
  today,
}: {
  alerts: IAlertService;
  push: IPushService;
  today: () => string;
}) {
  const router = express.Router();

  router.get('/alerts', (req, res) => res.json(alerts.getAlertInbox(req.query.limit)));

  router.post('/alerts/read', (req, res) => {
    alerts.markAllAlertsRead();
    res.json({ ok: true });
  });

  // Re-check alerts now (they also run after every sync).
  router.post('/alerts/check', async (req, res) => res.json(await alerts.checkAlertsNow(today())));

  router.get('/push/key', (req, res) => res.json({ publicKey: push.getVapidPublicKey() }));

  router.post('/push/subscribe', (req, res) => {
    push.subscribePush(req.body?.subscription);
    res.json({ subscribed: true });
  });

  router.post('/push/unsubscribe', (req, res) => {
    push.unsubscribePush(req.body?.endpoint);
    res.json({ subscribed: false });
  });

  router.post('/push/test', async (req, res) => res.json(await push.sendTestNotification()));

  return router;
}
