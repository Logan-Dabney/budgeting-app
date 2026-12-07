import express from 'express';
import { backupStatus, backupAndRecord } from '../domains/backup/backup.ts';
import type { Data } from '../db/index.ts';
import type { IBudgetSettingsService } from '../domains/budget/interfaces/budget-settings-service.ts';

// Backups and settings.
export default function settingsRoutes({
  data,
  budgetSettingsService,
  config,
  now,
  timezone,
}: {
  // Backups still take the whole store bag until follow-up PR 13.
  data: Data;
  budgetSettingsService: IBudgetSettingsService;
  config;
  now: () => Date;
  timezone: string;
}) {
  const router = express.Router();

  router.get('/backup', (req, res) => res.json(backupStatus(data, config.backup, { now: now() })));
  router.post('/backup', async (req, res) => {
    const result = backupAndRecord(data, config.backup || {}, { now: now(), timezone });
    res
      .status(result.ok ? 200 : 400)
      .json({ ...backupStatus(data, config.backup, { now: now() }), ok: result.ok, error: result.error });
  });

  router.get('/settings', (req, res) => res.json(budgetSettingsService.getBudgetSettings()));
  router.put('/settings', (req, res) => res.json(budgetSettingsService.saveBudgetSettings(req.body || {})));

  return router;
}
