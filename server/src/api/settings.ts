import express from 'express';
import type { IBackupService } from '../domains/backup/interfaces/backup-service.ts';
import type { IBudgetSettingsService } from '../domains/budget/interfaces/budget-settings-service.ts';
import type { BackupSettings } from '../domains/backup/types/backup.ts';

// Backups and settings.
export default function settingsRoutes({
  backupService,
  budgetSettingsService,
  config,
  now,
  timezone,
}: {
  backupService: IBackupService;
  budgetSettingsService: IBudgetSettingsService;
  config: { backup?: BackupSettings };
  now: () => Date;
  timezone: string;
}) {
  const router = express.Router();

  router.get('/backup', (req, res) => res.json(backupService.getBackupStatus(config.backup, { now: now() })));
  router.post('/backup', async (req, res) => {
    const result = backupService.runBackupAndRecord(config.backup || {}, { now: now(), timezone });
    res
      .status(result.ok ? 200 : 400)
      .json({ ...backupService.getBackupStatus(config.backup, { now: now() }), ok: result.ok, error: result.error });
  });

  router.get('/settings', (req, res) => res.json(budgetSettingsService.getBudgetSettings()));
  router.put('/settings', (req, res) => res.json(budgetSettingsService.saveBudgetSettings(req.body || {})));

  return router;
}
