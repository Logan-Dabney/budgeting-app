import express from 'express';
import { subscribePush, unsubscribePush } from '../domains/alerts/push.ts';
import { listAlerts, markAlertsRead, checkAlertsNow, sendTestNotification } from '../domains/alerts/alerts.ts';

// Alerts and web push.
export default function alertsRoutes({ data, notifier, pushPublicKey, today }) {
  const router = express.Router();

  router.get('/alerts', (req, res) => res.json(listAlerts(data, req.query.limit)));

  router.post('/alerts/read', (req, res) => {
    markAlertsRead(data);
    res.json({ ok: true });
  });

  // Re-check alerts now (they also run after every sync).
  router.post('/alerts/check', async (req, res) => res.json(await checkAlertsNow(data, today(), notifier)));

  router.get('/push/key', (req, res) => res.json({ publicKey: pushPublicKey }));

  router.post('/push/subscribe', (req, res) => {
    subscribePush(data, req.body?.subscription);
    res.json({ subscribed: true });
  });

  router.post('/push/unsubscribe', (req, res) => {
    unsubscribePush(data, req.body?.endpoint);
    res.json({ subscribed: false });
  });

  router.post('/push/test', async (req, res) => res.json(await sendTestNotification(notifier)));

  return router;
}
