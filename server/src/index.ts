import { loadConfig } from './config/config.ts';
import { openDatabase } from './db/index.ts';
import { describePlaidError } from './clients/plaid/plaid-client.ts';
import { checkVapidKeys } from './clients/web-push/push-client.ts';
import { createApp } from './app.ts';
import { buildStores, buildClients, buildServices } from './wiring.ts';
import { syncAll } from './domains/accounts/sync.ts';
import { afterSync, scheduledTick } from './jobs/scheduler.ts';
import { createAsk } from './domains/ask/ask.ts';
import { seedDemo } from './domains/demo/demo.ts';
import { VERSION } from './config/version.ts';

const config = loadConfig();
const db = openDatabase(config.databasePath);
const stores = buildStores(db);
// Until follow-up PR 14, the code that hasn't moved to services takes the stores as one bag, `data`.
const data = stores;
if (config.demo) {
  // Demo mode: fill an empty database with made-up data on first start.
  const empty = !data.links.hasAnyLink();
  if (empty) console.log(`Demo mode: added ${seedDemo(data, config)} made-up transactions.`);
  console.log(
    `Demo mode is on. Linking real accounts is off.${config.demoPasscodeHint ? ` Passcode: ${config.demoPasscodeHint}` : ''}`,
  );
}
// The outside services, built from the settings and handed to the parts that use them
// (wiring.ts), then the services. Building the push service makes the web push keys
// if there are none yet; bad keys stop the server here, not at the first send.
const clients = buildClients(config);
const services = buildServices(stores, clients, config);
checkVapidKeys(services.pushService.getVapidKeys());
const { plaid, rentcast } = clients;
const ask = clients.claude ? createAsk({ client: clients.claude }) : null;
const app = createApp({
  stores,
  services,
  plaid: { link: plaid.link, sync: plaid.sync },
  rentcast,
  config,
  ask,
});

app.listen(config.port, config.host, () => {
  console.log(
    `Budget server ${VERSION} listening on http://${config.host}:${config.port} (${config.demo ? 'demo mode' : `Plaid ${config.plaidEnv}`})`,
  );
});

if (config.autoSyncHours > 0) {
  setInterval(
    async () => {
      try {
        console.log(
          'Auto-sync:',
          JSON.stringify(await syncAll(data, plaid.sync, config.encryptionKey, { timezone: config.timezone })),
        );
        await afterSync({ data, alertService: services.alertService, pushService: services.pushService, config });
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
    data,
    alertService: services.alertService,
    pushService: services.pushService,
    budgetSettingsService: services.budgetSettingsService,
    config,
    rentcastClient: rentcast,
  }).catch((err) => console.error('Scheduled job failed:', err.message));
tick();
setInterval(tick, 10 * 60 * 1000).unref();
