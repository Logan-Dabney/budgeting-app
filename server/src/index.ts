import { getConfigSecrets, loadConfig } from './config/config.ts';
import { openDatabase } from './db/index.ts';
import { checkVapidKeys } from './clients/web-push/push-client.ts';
import { createApp } from './app.ts';
import { buildLogService, buildStores, buildConfigService, buildClients, buildServices } from './wiring.ts';
import { afterSync, createAutoSync, createHistorySync, scheduledTick } from './jobs/scheduler.ts';
import { VERSION } from './config/version.ts';

// A wrong or missing setting in .env stops the server here, before the database is touched.
const envConfig = loadConfig();
const { databasePath } = envConfig;
// What the log blanks: the secrets in .env, then the ones the database holds as soon as they are read.
const secretSources = [() => getConfigSecrets(envConfig)];
const logService = buildLogService(databasePath, () => secretSources.flatMap((getSecrets) => getSecrets()));
// Stops as Node would, but Node prints the whole error, which can hold request headers.
// Unhandled rejections come here too.
process.on('uncaughtException', (err) => {
  logService.logError('The server stopped because of an error', err);
  process.exit(1);
});
const db = openDatabase(databasePath);
const stores = buildStores(db);
// The settings in effect: what is saved in the app over .env. Parts that keep running ask for
// them each time (getConfig), so a save in the app applies without a restart.
const configService = buildConfigService(stores, process.env);
const getConfig = () => configService.getConfig();
secretSources.push(() => getConfigSecrets(getConfig()));
const savedKeys = configService.getSavedConfigKeys();
if (savedKeys.length) logService.logInfo(`Settings saved in the app, used over .env: ${savedKeys.join(', ')}`);
for (const { group, keys } of configService.getConfigProblems())
  logService.logError(`Saved settings that can't be used (${group}): ${keys.join(', ')}. Enter them again.`);
// The outside services, built from the settings and handed to the parts that use them
// (wiring.ts), then the services. Building the push service makes the web push keys
// if there are none yet; bad keys stop the server here, not at the first send.
const clients = buildClients(getConfig);
const services = buildServices(stores, clients, getConfig, logService);
secretSources.push(() => [services.pushService.getVapidKeys().privateKey]);
const config = getConfig();
if (config.demo) {
  // Demo mode: fill an empty database with made-up data on first start. Nothing has called an
  // outside service yet, and demo mode's Plaid client never does.
  const empty = !stores.links.hasAnyLink();
  if (empty) logService.logInfo(`Demo mode: added ${services.demoService.seedDemoData()} made-up transactions.`);
  logService.logInfo(
    `Demo mode is on. Linking real accounts is off.${config.demoPasscodeHint ? ` Passcode: ${config.demoPasscodeHint}` : ''}`,
  );
}
checkVapidKeys(services.pushService.getVapidKeys());
const app = createApp({ stores, services, configService, logService, getConfig });

app.listen(config.port, config.host, (err) => {
  // Another program has the port, say.
  if (err) {
    logService.logError(`The server can't listen on ${config.host}:${config.port}`, err);
    process.exit(1);
  }
  logService.logInfo(
    `Budget server ${VERSION} listening on http://${config.host}:${config.port} (${config.demo ? 'demo mode' : config.plaidClientId && config.plaidSecret ? `Plaid ${config.plaidEnv}` : 'no Plaid keys'})`,
  );
});

const runAfterSync = () =>
  afterSync({
    netWorthService: services.netWorthService,
    recurringService: services.recurringService,
    alertService: services.alertService,
    pushService: services.pushService,
    dateService: services.dateService,
  });

// The same sync service the routes use, so a sync already running for a connection is waited
// for, not repeated.
const autoSync = createAutoSync({
  getHours: () => getConfig().autoSyncHours,
  sync: async () => {
    const results = await services.syncService.syncAllConnections('auto');
    // The sync service has logged what went wrong.
    const counts = JSON.stringify(results, (key, value) => (/^(activity_)?error$/.test(key) ? true : value));
    logService.logInfo(`Auto-sync: ${counts}`);
    await runAfterSync();
  },
});
setInterval(() => autoSync().catch((err) => logService.logError('Auto-sync failed', err)), 60 * 1000).unref();

// A newly linked bank's older transactions arrive a little after its first ones.
services.historyLoadService.resumeHistoryLoads();
const historySync = createHistorySync({
  historyLoadService: services.historyLoadService,
  syncService: services.syncService,
  runAfterSync,
});
setInterval(
  () => historySync().catch((err) => logService.logError('Syncing new banks failed', err)),
  60 * 1000,
).unref();

// Every 10 minutes: record today's net worth and send the Sunday digest when it's due.
const tick = () =>
  scheduledTick({
    readonlyNetWorthSnapshotStore: stores.netWorthSnapshots,
    netWorthService: services.netWorthService,
    homeValueService: services.homeValueService,
    monthlyReportService: services.monthlyReportService,
    yearReviewService: services.yearReviewService,
    backupService: services.backupService,
    alertService: services.alertService,
    pushService: services.pushService,
    budgetSettingsService: services.budgetSettingsService,
    receiptService: services.receiptService,
    configService,
    dateService: services.dateService,
    logService,
    getConfig,
  }).catch((err) => logService.logError('Scheduled job failed', err));
tick();
setInterval(tick, 10 * 60 * 1000).unref();
