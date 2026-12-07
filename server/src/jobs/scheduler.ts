// Work that runs after each sync and on a timer.
import { localParts } from '../utils/dates.ts';
import { loadRecurring } from '../domains/planning/recurring.ts';
import { recordNetWorth } from '../domains/insights/networth.ts';
import { refreshHomeValues } from '../domains/home/homevalue.ts';
import { reportDue, createMonthlyReportAlert } from '../domains/insights/report.ts';
import { backupIfDue, backupAlerts } from '../domains/backup/backup.ts';
import type { Data } from '../db/index.ts';
import type { loadConfig } from '../config/config.ts';
import type { IAlertService } from '../domains/alerts/interfaces/alert-service.ts';
import type { IPushService } from '../domains/alerts/interfaces/push-service.ts';
import type { IReadonlyBudgetSettingsService } from '../domains/budget/interfaces/budget-settings-service.ts';
import type { IRentCastClient } from '../clients/rentcast/interfaces/rentcast-client.ts';

type Config = ReturnType<typeof loadConfig>;

// `data` is the whole store bag, for the areas that haven't moved to services yet (until
// follow-up PR 14); new alerts are raised by the alert service and sent by the push service,
// and the budget settings come from their service.
export async function afterSync({
  data,
  alerts,
  push,
  config,
  now = () => new Date(),
}: {
  data: Data;
  alerts: IAlertService;
  push: Pick<IPushService, 'sendAlerts'>;
  config: Pick<Config, 'timezone'>;
  now?: () => Date;
}) {
  const { date } = localParts(config.timezone, now());
  recordNetWorth(data, date);
  const created = alerts.checkAlerts(date, { recurring: loadRecurring(data, date) });
  await push.sendAlerts(created);
  return created;
}

// Runs every few minutes: daily net worth point, the Sunday digest, and the
// monthly report on the 1st, and the nightly backup.
// Also checks home values; each home gets a new estimate about once a month.
export async function scheduledTick({
  data,
  alerts,
  push,
  budgetSettings,
  config,
  now = () => new Date(),
  rentcast = null,
}: {
  data: Data;
  alerts: IAlertService;
  push: Pick<IPushService, 'sendAlerts'>;
  budgetSettings: IReadonlyBudgetSettingsService;
  config: Config;
  now?: () => Date;
  rentcast?: IRentCastClient | null;
}) {
  const parts = localParts(config.timezone, now());
  if (rentcast) {
    const homes = await refreshHomeValues(data, {
      rentcast,
      today: parts.date,
      limit: config.rentcastMonthlyLimit,
    });
    for (const h of homes.filter((x) => !x.limited))
      console.log(h.error ? `Home value for ${h.name} failed: ${h.error}` : `Home value for ${h.name}: ${h.value}`);
    if (homes.some((h) => !h.error)) recordNetWorth(data, parts.date);
  }
  if (!data.netWorthSnapshots.hasNetWorthSnapshotOn(parts.date)) recordNetWorth(data, parts.date);
  const settings = budgetSettings.getBudgetSettings();
  const created = [];
  if (settings.digestEnabled && parts.weekday === 'Sun' && parts.hour >= settings.digestHour) {
    created.push(...alerts.createDigestAlert(parts.date));
  }
  const reportMonth = reportDue(data, parts);
  if (reportMonth) created.push(...createMonthlyReportAlert(data, reportMonth));
  if (config.backup) {
    const opts = { now: now(), timezone: config.timezone };
    const result = backupIfDue(data, config.backup, opts);
    if (result)
      console.log(
        result.ok
          ? `Backup written: ${result.file}${result.deleted.length ? ` (removed ${result.deleted.length} old)` : ''}`
          : `Backup failed: ${result.error}`,
      );
    created.push(...alerts.addAlerts(backupAlerts(data, config.backup, opts)));
  }
  await push.sendAlerts(created);
  return created;
}
