import express from 'express';
import { isPushEndpoint } from '../security.js';
import { checkAlerts } from '../alerts.js';

// Alerts and web push.
export default function alertsRoutes({ db, notifier, pushPublicKey, now, today }) {
  const router = express.Router();

  router.get('/alerts', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const rows = db
      .prepare('SELECT * FROM alerts ORDER BY id DESC LIMIT ?')
      .all(limit)
      .map((a) => ({ ...a, data: a.data ? JSON.parse(a.data) : null, read: Boolean(a.read) }));
    const unread = db.prepare('SELECT COUNT(*) AS n FROM alerts WHERE read = 0').get().n;
    res.json({ unread, alerts: rows });
  });

  router.post('/alerts/read', (req, res) => {
    db.prepare('UPDATE alerts SET read = 1 WHERE read = 0').run();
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
    db.prepare(
      `INSERT INTO push_subscriptions (endpoint, subscription) VALUES (?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET subscription = excluded.subscription`,
    ).run(clean.endpoint, JSON.stringify(clean));
    res.json({ subscribed: true });
  });

  router.post('/push/unsubscribe', (req, res) => {
    if (req.body?.endpoint) db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(req.body.endpoint);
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
