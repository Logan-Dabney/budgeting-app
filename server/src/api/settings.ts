import express from 'express';
import { getBudgetSettings, saveBudgetSettings } from '../domains/budget/settings.ts';
import { backupStatus, backupAndRecord } from '../domains/backup/backup.ts';

// Backups and settings.
export default function settingsRoutes({ data, config, now, timezone }) {
  const router = express.Router();

  router.get('/backup', (req, res) => res.json(backupStatus(data, config.backup, { now: now() })));
  router.post('/backup', async (req, res) => {
    const result = backupAndRecord(data, config.backup || {}, { now: now(), timezone });
    res
      .status(result.ok ? 200 : 400)
      .json({ ...backupStatus(data, config.backup, { now: now() }), ok: result.ok, error: result.error });
  });

  router.get('/settings', (req, res) => res.json(getBudgetSettings(data)));
  router.put('/settings', (req, res) => res.json(saveBudgetSettings(data, req.body || {})));

  return router;
}
