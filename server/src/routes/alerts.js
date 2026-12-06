import express from 'express';
import { isPushEndpoint } from '../domains/alerts/push.ts';
import { checkAlerts } from '../domains/alerts/alerts.ts';
import { dataFor } from '../db/index.ts';

// Alerts and web push.
export default function alertsRoutes({ db, notifier, pushPublicKey, today }) {
  const router = express.Router();
  const { inbox, push } = dataFor(db).alerts;

  router.get('/alerts', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const rows = inbox
      .latest(limit)
      .map((a) => ({ ...a, data: a.data ? JSON.parse(a.data) : null, read: Boolean(a.read) }));
    const unread = inbox.unreadCount();
    res.json({ unread, alerts: rows });
  });

  router.post('/alerts/read', (req, res) => {
    inbox.markAllRead();
    res.json({ ok: true });
  });

  // Re-check alerts now (they also run after every sync).
  router.post('/alerts/check', async (req, res) => {
    const created = checkAlerts(db, today());
    await notifier?.send(created);
    res.json({ created: created.length });
  });

  router.get('/push/key', (req, res) => res.json({ publicKey: pushPublicKey }));

  router.post('/push/subscribe', (req, res) => {
    const sub = req.body?.subscription;
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
      return res.status(400).json({ error: 'A push subscription is required' });
    }
    if (!isPushEndpoint(sub.endpoint)) {
      return res.status(400).json({ error: 'That is not a known push service' });
    }
    const clean = {
      endpoint: String(sub.endpoint),
      expirationTime: sub.expirationTime ?? null,
      keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) },
    };
    push.save(clean.endpoint, JSON.stringify(clean));
    res.json({ subscribed: true });
  });

  router.post('/push/unsubscribe', (req, res) => {
    if (req.body?.endpoint) push.remove(req.body.endpoint);
    res.json({ subscribed: false });
  });

  router.post('/push/test', async (req, res) => {
    const result = await notifier?.send([
      { kind: 'test', title: 'Notifications are on', body: "You'll hear from Budget here.", url: '#/insights' },
    ]);
    res.json(result ?? { sent: 0 });
  });

  return router;
}
