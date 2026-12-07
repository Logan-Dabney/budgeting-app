import express from 'express';
import type { IBackupService } from '../domains/backup/interfaces/backup-service.ts';
import type { IBudgetSettingsService } from '../domains/budget/interfaces/budget-settings-service.ts';

// Backups and settings.
export default function settingsRoutes({
  backups,
  budgetSettings,
  config,
  now,
  timezone,
}: {
  backups: IBackupService;
  budgetSettings: IBudgetSettingsService;
  config;
  now: () => Date;
  timezone: string;
}) {
  const router = express.Router();

  router.get('/backup', (req, res) => res.json(backups.getBackupStatus(config.backup, { now: now() })));
  router.post('/backup', async (req, res) => {
    const result = backups.runBackupAndRecord(config.backup || {}, { now: now(), timezone });
    res
      .status(result.ok ? 200 : 400)
      .json({ ...backups.getBackupStatus(config.backup, { now: now() }), ok: result.ok, error: result.error });
  });

  router.get('/settings', (req, res) => res.json(budgetSettings.getBudgetSettings()));
  router.put('/settings', (req, res) => res.json(budgetSettings.saveBudgetSettings(req.body || {})));

  return router;
}
