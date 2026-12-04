// Work that runs after each sync and on a timer.
import { localParts } from './dates.js';
import { loadRecurring } from './recurring.js';
import { checkAlerts, createDigestAlert } from './alerts.js';
import { recordNetWorth } from './networth.js';
import { getSettings } from './budget.js';
import { refreshHomeValues } from './homevalue.js';
import { reportDue, createMonthlyReportAlert } from './report.js';

export async function afterSync({ db, config, notifier, now = () => new Date() }) {
  const { date } = localParts(config.timezone, now());
  recordNetWorth(db, date);
  const alerts = checkAlerts(db, date, { recurring: loadRecurring(db, date) });
  await notifier?.send(alerts);
  return alerts;
}

// Runs every few minutes: daily net worth point, the Sunday digest, and the
// monthly report on the 1st.
// Also checks home values; each home gets a new estimate about once a month.
export async function scheduledTick({ db, config, notifier, now = () => new Date(), fetchImpl }) {
  const parts = localParts(config.timezone, now());
  if (config.rentcastApiKey) {
    const homes = await refreshHomeValues(db, {
      apiKey: config.rentcastApiKey, today: parts.date, fetchImpl, limit: config.rentcastMonthlyLimit,
    });
    for (const h of homes.filter((x) => !x.limited)) console.log(h.error ? `Home value for ${h.name} failed: ${h.error}` : `Home value for ${h.name}: ${h.value}`);
    if (homes.some((h) => !h.error)) recordNetWorth(db, parts.date);
  }
  if (!db.prepare('SELECT 1 FROM net_worth_snapshots WHERE date = ?').get(parts.date)) recordNetWorth(db, parts.date);
  const settings = getSettings(db);
  const created = [];
  if (settings.digestEnabled && parts.weekday === 'Sun' && parts.hour >= settings.digestHour) {
    created.push(...createDigestAlert(db, parts.date));
  }
  const reportMonth = reportDue(db, parts);
  if (reportMonth) created.push(...createMonthlyReportAlert(db, reportMonth));
  await notifier?.send(created);
  return created;
}
