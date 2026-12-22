import express from 'express';
import { requireOwner } from './middleware/auth.ts';
import type { IBackupService } from '../domains/backup/interfaces/backup-service.ts';
import type { IBudgetSettingsService } from '../domains/budget/interfaces/budget-settings-service.ts';
import type { BackupSettings } from '../domains/backup/types/backup.ts';

// Backups and settings.
export default function settingsRoutes({
  backupService,
  budgetSettingsService,
  getConfig,
  now,
}: {
  backupService: IBackupService;
  budgetSettingsService: IBudgetSettingsService;
  getConfig: () => { backup?: BackupSettings; timezone?: string };
  now: () => Date;
}) {
  const router = express.Router();

  router.get('/backup', requireOwner, (req, res) =>
    res.json(backupService.getBackupStatus(getConfig().backup, { now: now() })),
  );
  router.post('/backup', requireOwner, async (req, res) => {
    const config = getConfig();
    const result = backupService.runBackupAndRecord(config.backup || {}, { now: now(), timezone: config.timezone });
    res
      .status(result.ok ? 200 : 400)
      .json({ ...backupService.getBackupStatus(config.backup, { now: now() }), ok: result.ok, error: result.error });
  });

  router.get('/settings', (req, res) => res.json(budgetSettingsService.getBudgetSettings()));
  router.put('/settings', (req, res) => res.json(budgetSettingsService.saveBudgetSettings(req.body || {})));

  return router;
}
