// Work that runs after each sync and on a timer.
import { localParts } from '../utils/dates.ts';
import type { Config } from '../config/config.ts';
import type { IReadonlyNetWorthSnapshotStore } from '../db/interfaces/net-worth-snapshot-store.ts';
import type { IAlertService } from '../domains/alerts/interfaces/alert-service.ts';
import type { IPushService } from '../domains/alerts/interfaces/push-service.ts';
import type { IReadonlyBudgetSettingsService } from '../domains/budget/interfaces/budget-settings-service.ts';
import type { INetWorthService } from '../domains/insights/interfaces/net-worth-service.ts';
import type { IReadonlyRecurringService } from '../domains/planning/interfaces/recurring-service.ts';
import type { IHomeValueService } from '../domains/home/interfaces/home-value-service.ts';
import type { IMonthlyReportService } from '../domains/insights/interfaces/monthly-report-service.ts';
import type { IBackupService } from '../domains/backup/interfaces/backup-service.ts';
import type { IReadonlyConfigService } from '../domains/config/interfaces/config-service.ts';
import type { IHistoryLoadService } from '../domains/accounts/interfaces/history-load-service.ts';
import type { ISyncService } from '../domains/accounts/interfaces/sync-service.ts';
import type { ILogService } from '../domains/logging/interfaces/log-service.ts';
import type { IReceiptService } from '../domains/transactions/interfaces/receipt-service.ts';

// Today's net worth point, then new alerts, raised by the alert service and sent by the push
// service.
export async function afterSync({
  netWorthService,
  recurringService,
  alertService,
  pushService,
  config,
  now = () => new Date(),
}: {
  netWorthService: INetWorthService;
  recurringService: IReadonlyRecurringService;
  alertService: IAlertService;
  pushService: Pick<IPushService, 'sendAlerts'>;
  config: Pick<Config, 'timezone'>;
  now?: () => Date;
}) {
  const { date } = localParts(config.timezone, now());
  netWorthService.recordNetWorth(date);
  const created = alertService.checkAlerts(date, { recurring: recurringService.getRecurring(date) });
  await pushService.sendAlerts(created);
  return created;
}

// Runs every few minutes: daily net worth point, the Sunday digest, and the
// monthly report on the 1st, and the nightly backup.
// Also checks home values; each home gets a new estimate about once a month.
export async function scheduledTick({
  readonlyNetWorthSnapshotStore,
  netWorthService,
  homeValueService,
  monthlyReportService,
  backupService,
  alertService,
  pushService,
  budgetSettingsService,
  receiptService,
  configService,
  logService,
  getConfig,
  now = () => new Date(),
}: {
  readonlyNetWorthSnapshotStore: IReadonlyNetWorthSnapshotStore;
  netWorthService: INetWorthService;
  homeValueService: IHomeValueService;
  monthlyReportService: IMonthlyReportService;
  backupService: IBackupService;
  alertService: IAlertService;
  pushService: Pick<IPushService, 'sendAlerts'>;
  budgetSettingsService: IReadonlyBudgetSettingsService;
  receiptService: Pick<IReceiptService, 'purgeDeletedReceipts'>;
  configService: Pick<IReadonlyConfigService, 'getConfigAlerts'>;
  logService: ILogService;
  /** The settings in effect, asked for again after the home value lookups: one may be saved meanwhile. */
  getConfig: () => Config;
  now?: () => Date;
}) {
  // Receipt photos deleted long enough ago that Undo has passed go for good. A failure here
  // mustn't stop the alerts and backups below.
  try {
    receiptService.purgeDeletedReceipts(now());
  } catch (err) {
    logService.logError('Clearing deleted receipt photos failed', err);
  }
  const parts = localParts(getConfig().timezone, now());
  if (homeValueService.hasHomeValueLookups()) {
    const homes = await homeValueService.refreshHomeValues(parts.date);
    // Failures are logged where they happen (home-value-service.ts), and never the value itself.
    for (const h of homes.filter((x) => !x.error)) logService.logInfo(`Updated the value of ${h.name}`);
    if (homes.some((h) => !h.error)) netWorthService.recordNetWorth(parts.date);
  }
  if (!readonlyNetWorthSnapshotStore.hasNetWorthSnapshotOn(parts.date)) netWorthService.recordNetWorth(parts.date);
  const settings = budgetSettingsService.getBudgetSettings();
  const created = [];
  if (settings.digestEnabled && parts.weekday === 'Sun' && parts.hour >= settings.digestHour) {
    created.push(...alertService.createDigestAlert(parts.date));
  }
  created.push(...alertService.addAlerts(configService.getConfigAlerts(parts.date)));
  const reportMonth = monthlyReportService.getDueReportMonth(parts);
  if (reportMonth) created.push(...monthlyReportService.createMonthlyReportAlert(reportMonth));
  const config = getConfig();
  if (config.backup) {
    const opts = { now: now(), timezone: config.timezone };
    const result = backupService.runBackupIfDue(config.backup, opts);
    if (result?.ok)
      logService.logInfo(
        `Backup written: ${result.file}${result.deleted.length ? ` (removed ${result.deleted.length} old)` : ''}`,
      );
    created.push(...alertService.addAlerts(backupService.getBackupAlerts(config.backup, opts)));
  }
  await pushService.sendAlerts(created);
  return created;
}

/**
 * Runs `sync` every so many hours. Call the function it returns often (every minute): it asks for
 * the hours each time, so a change in Settings applies without a restart. 0 hours is off. The wait
 * starts again when a sync starts, and when the server does.
 */
export function createAutoSync({
  getHours,
  sync,
  now = () => performance.now(), // not the clock time, which can be set back
}: {
  getHours: () => number;
  sync: () => Promise<unknown>;
  now?: () => number;
}): () => Promise<void> {
  let last = now();
  return async () => {
    const hours = getHours();
    if (hours <= 0) {
      // Turning it back on waits the full time, rather than syncing at once.
      last = now();
      return;
    }
    if (now() - last < hours * 60 * 60 * 1000) return;
    last = now();
    await sync();
  };
}

/**
 * Syncs the banks whose older transactions are still coming in (domains/accounts/history-load-service.ts).
 * Call the function it returns every minute. `runAfterSync` runs once, when the last of them is
 * done: alerts that depend on the past wait until then. It runs with automatic sync off too.
 */
export function createHistorySync({
  historyLoadService,
  syncService,
  runAfterSync,
}: {
  historyLoadService: IHistoryLoadService;
  syncService: Pick<ISyncService, 'syncConnection'>;
  runAfterSync: () => Promise<unknown>;
}): () => Promise<void> {
  let wasLoading = false;
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      const links = historyLoadService.takeLinksToSync();
      if (links.length) wasLoading = true;
      for (const link of links) await syncService.syncConnection(link, 'auto');
      if (!wasLoading || historyLoadService.isHistoryLoading()) return;
      await runAfterSync();
      wasLoading = false;
    } finally {
      running = false;
    }
  };
}
