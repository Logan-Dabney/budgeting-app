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

type Config = ReturnType<typeof loadConfig>;

// Today's net worth point, then new alerts, raised by the alert service and sent by the push
// service.
export async function afterSync({
  netWorth,
  recurring,
  alerts,
  push,
  config,
  now = () => new Date(),
}: {
  netWorth: INetWorthService;
  recurring: IReadonlyRecurringService;
  alerts: IAlertService;
  push: Pick<IPushService, 'sendAlerts'>;
  config: Pick<Config, 'timezone'>;
  now?: () => Date;
}) {
  const { date } = localParts(config.timezone, now());
  netWorth.recordNetWorth(date);
  const created = alerts.checkAlerts(date, { recurring: recurring.getRecurring(date) });
  await push.sendAlerts(created);
  return created;
}

// Runs every few minutes: daily net worth point, the Sunday digest, and the
// monthly report on the 1st, and the nightly backup.
// Also checks home values; each home gets a new estimate about once a month.
export async function scheduledTick({
  netWorthSnapshots,
  netWorth,
  homeValues,
  monthlyReports,
  backups,
  alerts,
  push,
  budgetSettings,
  config,
  now = () => new Date(),
}: {
  netWorthSnapshots: IReadonlyNetWorthSnapshotStore;
  netWorth: INetWorthService;
  homeValues: IHomeValueService;
  monthlyReports: IMonthlyReportService;
  backups: IBackupService;
  alerts: IAlertService;
  push: Pick<IPushService, 'sendAlerts'>;
  budgetSettings: IReadonlyBudgetSettingsService;
  config: Config;
  now?: () => Date;
}) {
  const parts = localParts(config.timezone, now());
  if (homeValues.hasHomeValueLookups()) {
    const homes = await homeValues.refreshHomeValues(parts.date);
    for (const h of homes.filter((x) => !x.limited))
      console.log(h.error ? `Home value for ${h.name} failed: ${h.error}` : `Home value for ${h.name}: ${h.value}`);
    if (homes.some((h) => !h.error)) netWorth.recordNetWorth(parts.date);
  }
  if (!netWorthSnapshots.hasNetWorthSnapshotOn(parts.date)) netWorth.recordNetWorth(parts.date);
  const settings = budgetSettings.getBudgetSettings();
  const created = [];
  if (settings.digestEnabled && parts.weekday === 'Sun' && parts.hour >= settings.digestHour) {
    created.push(...alerts.createDigestAlert(parts.date));
  }
  const reportMonth = monthlyReports.getDueReportMonth(parts);
  if (reportMonth) created.push(...monthlyReports.createMonthlyReportAlert(reportMonth));
  if (config.backup) {
    const opts = { now: now(), timezone: config.timezone };
    const result = backups.runBackupIfDue(config.backup, opts);
    if (result)
      console.log(
        result.ok
          ? `Backup written: ${result.file}${result.deleted.length ? ` (removed ${result.deleted.length} old)` : ''}`
          : `Backup failed: ${result.error}`,
      );
    created.push(...alerts.addAlerts(backups.getBackupAlerts(config.backup, opts)));
  }
  await push.sendAlerts(created);
  return created;
}
