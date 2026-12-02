// Work that runs after each sync and on a timer.
import { localParts } from './dates.js';
import { loadRecurring } from './recurring.js';
import { checkAlerts, createDigestAlert } from './alerts.js';
import { recordNetWorth } from './networth.js';
import { getSettings } from './budget.js';

export async function afterSync({ db, config, notifier, now = () => new Date() }) {
  const { date } = localParts(config.timezone, now());
  recordNetWorth(db, date);
  const alerts = checkAlerts(db, date, { recurring: loadRecurring(db, date) });
  await notifier?.send(alerts);
  return alerts;
}

// Runs every few minutes: daily net worth point, and the Sunday digest.
export async function scheduledTick({ db, config, notifier, now = () => new Date() }) {
  const parts = localParts(config.timezone, now());
  if (!db.prepare('SELECT 1 FROM net_worth_snapshots WHERE date = ?').get(parts.date)) recordNetWorth(db, parts.date);
  const settings = getSettings(db);
  if (settings.digestEnabled && parts.weekday === 'Sun' && parts.hour >= settings.digestHour) {
    const created = createDigestAlert(db, parts.date);
    await notifier?.send(created);
    return created;
  }
  return [];
}
