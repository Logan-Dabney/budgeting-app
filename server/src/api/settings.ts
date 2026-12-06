import express from 'express';
import { getSettings, saveSettings } from '../domains/budget/settings.ts';
import { backupStatus, backupAndRecord } from '../domains/backup/backup.ts';

// Backups and settings.
export default function settingsRoutes({ db, config, now, timezone }) {
  const router = express.Router();

  router.get('/backup', (req, res) => res.json(backupStatus(db, config.backup, { now: now() })));
  router.post('/backup', async (req, res) => {
    const result = backupAndRecord(db, config.backup || {}, { now: now(), timezone });
    res
      .status(result.ok ? 200 : 400)
      .json({ ...backupStatus(db, config.backup, { now: now() }), ok: result.ok, error: result.error });
  });

  router.get('/settings', (req, res) => res.json(getSettings(db)));
  router.put('/settings', (req, res) => res.json(saveSettings(db, req.body || {})));

  return router;
}
