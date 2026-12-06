// Work that runs after each sync and on a timer.
import { localParts } from '../utils/dates.ts';
import { loadRecurring } from '../domains/planning/recurring.ts';
import { checkAlerts, createDigestAlert, addAlerts } from '../domains/alerts/alerts.ts';
import { recordNetWorth } from '../domains/insights/networth.ts';
import { getSettings } from '../domains/budget/settings.ts';
import { refreshHomeValues } from '../domains/home/homevalue.ts';
import { reportDue, createMonthlyReportAlert } from '../domains/insights/report.ts';
import { backupIfDue, backupAlerts } from '../domains/backup/backup.ts';
import { dataFor } from '../db/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { loadConfig } from '../config/config.ts';
import type { createNotifier } from '../domains/alerts/alerts.ts';
import type { RentCastClient } from '../types/clients.ts';

type Config = ReturnType<typeof loadConfig>;
type Notifier = ReturnType<typeof createNotifier>;

export async function afterSync({ db, config, notifier, now = () => new Date() }) {
  const { date } = localParts(config.timezone, now());
  recordNetWorth(db, date);
  const alerts = checkAlerts(db, date, { recurring: loadRecurring(db, date) });
  await notifier?.send(alerts);
  return alerts;
}

// Runs every few minutes: daily net worth point, the Sunday digest, and the
// monthly report on the 1st, and the nightly backup.
// Also checks home values; each home gets a new estimate about once a month.
export async function scheduledTick({
  db,
  config,
  notifier,
  now = () => new Date(),
  rentcast = null,
}: {
  db: DatabaseSync;
  config: Config;
  notifier: Notifier;
  now?: () => Date;
  rentcast?: RentCastClient | null;
}) {
  const parts = localParts(config.timezone, now());
  if (rentcast) {
    const homes = await refreshHomeValues(db, {
      rentcast,
      today: parts.date,
      limit: config.rentcastMonthlyLimit,
    });
    for (const h of homes.filter((x) => !x.limited))
      console.log(h.error ? `Home value for ${h.name} failed: ${h.error}` : `Home value for ${h.name}: ${h.value}`);
    if (homes.some((h) => !h.error)) recordNetWorth(db, parts.date);
  }
  if (!dataFor(db).history.netWorth.has(parts.date)) recordNetWorth(db, parts.date);
  const settings = getSettings(db);
  const created = [];
  if (settings.digestEnabled && parts.weekday === 'Sun' && parts.hour >= settings.digestHour) {
    created.push(...createDigestAlert(db, parts.date));
  }
  const reportMonth = reportDue(db, parts);
  if (reportMonth) created.push(...createMonthlyReportAlert(db, reportMonth));
  if (config.backup) {
    const opts = { now: now(), timezone: config.timezone };
    const result = backupIfDue(db, config.backup, opts);
    if (result)
      console.log(
        result.ok
          ? `Backup written: ${result.file}${result.deleted.length ? ` (removed ${result.deleted.length} old)` : ''}`
          : `Backup failed: ${result.error}`,
      );
    created.push(...addAlerts(db, backupAlerts(db, config.backup, opts)));
  }
  await notifier?.send(created);
  return created;
}
