import { loadConfig } from './config/config.ts';
import { openDatabase } from './db/index.ts';
import { describePlaidError } from './clients/plaid/plaid-client.ts';
import { checkVapidKeys } from './clients/web-push/push-client.ts';
import { createApp } from './app.ts';
import { buildStores, buildConfigService, buildClients, buildServices } from './wiring.ts';
import { afterSync, createAutoSync, createHistorySync, scheduledTick } from './jobs/scheduler.ts';
import { VERSION } from './config/version.ts';

// A wrong or missing setting in .env stops the server here, before the database is touched.
const { databasePath } = loadConfig();
const db = openDatabase(databasePath);
const stores = buildStores(db);
// The settings in effect: what is saved in the app over .env. Parts that keep running ask for
// them each time (getConfig), so a save in the app applies without a restart.
const configService = buildConfigService(stores, process.env);
const getConfig = () => configService.getConfig();
const savedKeys = configService.getSavedConfigKeys();
if (savedKeys.length) console.log(`Settings saved in the app, used over .env: ${savedKeys.join(', ')}`);
for (const { group, keys } of configService.getConfigProblems())
  console.error(`Saved settings that can't be used (${group}): ${keys.join(', ')}. Enter them again.`);
// The outside services, built from the settings and handed to the parts that use them
// (wiring.ts), then the services. Building the push service makes the web push keys
// if there are none yet; bad keys stop the server here, not at the first send.
const clients = buildClients(getConfig);
const services = buildServices(stores, clients, getConfig);
const config = getConfig();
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
const app = createApp({ stores, services, configService, getConfig });

app.listen(config.port, config.host, () => {
  console.log(
    `Budget server ${VERSION} listening on http://${config.host}:${config.port} (${config.demo ? 'demo mode' : config.plaidClientId && config.plaidSecret ? `Plaid ${config.plaidEnv}` : 'no Plaid keys'})`,
  );
});

const runAfterSync = () =>
  afterSync({
    netWorthService: services.netWorthService,
    recurringService: services.recurringService,
    alertService: services.alertService,
    pushService: services.pushService,
    config: getConfig(),
  });

// The same sync service the routes use, so a sync already running for a connection is waited
// for, not repeated.
const autoSync = createAutoSync({
  getHours: () => getConfig().autoSyncHours,
  sync: async () => {
    console.log('Auto-sync:', JSON.stringify(await services.syncService.syncAllConnections('auto')));
    await runAfterSync();
  },
});
setInterval(
  () => autoSync().catch((err) => console.error('Auto-sync failed:', describePlaidError(err))),
  60 * 1000,
).unref();

// A newly linked bank's older transactions arrive a little after its first ones.
services.historyLoadService.resumeHistoryLoads(new Date());
const historySync = createHistorySync({
  historyLoadService: services.historyLoadService,
  syncService: services.syncService,
  runAfterSync,
});
setInterval(
  () => historySync().catch((err) => console.error('Syncing new banks failed:', describePlaidError(err))),
  60 * 1000,
).unref();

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
    configService,
    getConfig,
  }).catch((err) => console.error('Scheduled job failed:', err.message));
tick();
setInterval(tick, 10 * 60 * 1000).unref();
