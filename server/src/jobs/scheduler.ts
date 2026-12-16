// Work that runs after each sync and on a timer.
import { localParts } from '../utils/dates.ts';
import type { loadConfig } from '../config/config.ts';
import type { IReadonlyNetWorthSnapshotStore } from '../db/interfaces/net-worth-snapshot-store.ts';
import type { IAlertService } from '../domains/alerts/interfaces/alert-service.ts';
import type { IPushService } from '../domains/alerts/interfaces/push-service.ts';
import type { IReadonlyBudgetSettingsService } from '../domains/budget/interfaces/budget-settings-service.ts';
import type { INetWorthService } from '../domains/insights/interfaces/net-worth-service.ts';
import type { IReadonlyRecurringService } from '../domains/planning/interfaces/recurring-service.ts';
import type { IHomeValueService } from '../domains/home/interfaces/home-value-service.ts';
import type { IMonthlyReportService } from '../domains/insights/interfaces/monthly-report-service.ts';
import type { IBackupService } from '../domains/backup/interfaces/backup-service.ts';
import type { IReceiptService } from '../domains/transactions/interfaces/receipt-service.ts';

type Config = ReturnType<typeof loadConfig>;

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
  config,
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
  config: Config;
  now?: () => Date;
}) {
  // Receipt photos deleted long enough ago that Undo has passed go for good. A failure here
  // mustn't stop the alerts and backups below.
  try {
    receiptService.purgeDeletedReceipts(now());
  } catch (err) {
    console.error('Clearing deleted receipt photos failed:', err);
  }
  const parts = localParts(config.timezone, now());
  if (homeValueService.hasHomeValueLookups()) {
    const homes = await homeValueService.refreshHomeValues(parts.date);
    for (const h of homes.filter((x) => !x.limited))
      console.log(h.error ? `Home value for ${h.name} failed: ${h.error}` : `Home value for ${h.name}: ${h.value}`);
    if (homes.some((h) => !h.error)) netWorthService.recordNetWorth(parts.date);
  }
  if (!readonlyNetWorthSnapshotStore.hasNetWorthSnapshotOn(parts.date)) netWorthService.recordNetWorth(parts.date);
  const settings = budgetSettingsService.getBudgetSettings();
  const created = [];
  if (settings.digestEnabled && parts.weekday === 'Sun' && parts.hour >= settings.digestHour) {
    created.push(...alertService.createDigestAlert(parts.date));
  }
  const reportMonth = monthlyReportService.getDueReportMonth(parts);
  if (reportMonth) created.push(...monthlyReportService.createMonthlyReportAlert(reportMonth));
  if (config.backup) {
    const opts = { now: now(), timezone: config.timezone };
    const result = backupService.runBackupIfDue(config.backup, opts);
    if (result)
      console.log(
        result.ok
          ? `Backup written: ${result.file}${result.deleted.length ? ` (removed ${result.deleted.length} old)` : ''}`
          : `Backup failed: ${result.error}`,
      );
    created.push(...alertService.addAlerts(backupService.getBackupAlerts(config.backup, opts)));
  }
  await pushService.sendAlerts(created);
  return created;
}
