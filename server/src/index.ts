import { loadConfig } from './config/config.ts';
import { openDatabase } from './db/index.ts';
import { describePlaidError } from './clients/plaid/plaid-client.ts';
import { checkVapidKeys } from './clients/web-push/push-client.ts';
import { createApp } from './app.ts';
import { buildStores, buildClients, buildServices } from './wiring.ts';
import { afterSync, scheduledTick } from './jobs/scheduler.ts';
import { VERSION } from './config/version.ts';

const config = loadConfig();
const db = openDatabase(config.databasePath);
const stores = buildStores(db);
// The outside services, built from the settings and handed to the parts that use them
// (wiring.ts), then the services. Building the push service makes the web push keys
// if there are none yet; bad keys stop the server here, not at the first send.
const clients = buildClients(config);
const services = buildServices(stores, clients, config);
if (config.demo) {
  // Demo mode: fill an empty database with made-up data on first start. Nothing has called an
  // outside service yet, and demo mode's Plaid client never does.
  const empty = !stores.links.hasAnyLink();
  if (empty) console.log(`Demo mode: added ${services.demoService.seedDemoData(config)} made-up transactions.`);
  console.log(
    `Demo mode is on. Linking real accounts is off.${config.demoPasscodeHint ? ` Passcode: ${config.demoPasscodeHint}` : ''}`,
  );
}
checkVapidKeys(services.pushService.getVapidKeys());
const app = createApp({ stores, services, config });

app.listen(config.port, config.host, () => {
  console.log(
    `Budget server ${VERSION} listening on http://${config.host}:${config.port} (${config.demo ? 'demo mode' : `Plaid ${config.plaidEnv}`})`,
  );
});

if (config.autoSyncHours > 0) {
  // The same sync service the routes use, so a sync already running for a connection is waited
  // for, not repeated.
  setInterval(
    async () => {
      try {
        console.log('Auto-sync:', JSON.stringify(await services.syncService.syncAllConnections()));
        await afterSync({
          netWorthService: services.netWorthService,
          recurringService: services.recurringService,
          alertService: services.alertService,
          pushService: services.pushService,
          config,
        });
      } catch (err) {
        console.error('Auto-sync failed:', describePlaidError(err));
      }
    },
    config.autoSyncHours * 60 * 60 * 1000,
  ).unref();
}

// Every 10 minutes: record today's net worth and send the Sunday digest when it's due.
const tick = () =>
  scheduledTick({
    readonlyNetWorthSnapshotStore: stores.netWorthSnapshots,
    netWorthService: services.netWorthService,
    homeValueService: services.homeValueService,
    monthlyReportService: services.monthlyReportService,
    backupService: services.backupService,
    alertService: services.alertService,
    pushService: services.pushService,
    budgetSettingsService: services.budgetSettingsService,
    receiptService: services.receiptService,
    config,
  }).catch((err) => console.error('Scheduled job failed:', err.message));
tick();
setInterval(tick, 10 * 60 * 1000).unref();
