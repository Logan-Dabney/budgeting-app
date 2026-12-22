// Fills the database with six months of made-up accounts and transactions,
// so the app can be tried before any real account is linked.
// Usage: npm run demo   (then npm start). Remove with: npm run demo -- --clear
// Or skip this and start the server with DEMO_MODE=true (see the README).
import { loadConfig } from '../src/config/config.ts';
import { openDatabase } from '../src/db/index.ts';
import { buildLogService, buildStores, buildClients, buildServices } from '../src/wiring.ts';

const config = loadConfig();
// The same stores and services the server runs with (src/wiring.ts). Seeding calls no outside service.
const stores = buildStores(openDatabase(config.databasePath));
const { demoService } = buildServices(
  stores,
  buildClients(() => config),
  () => config,
  buildLogService(':memory:', () => []), // on the terminal only
);

if (process.argv.includes('--clear')) {
  demoService.clearDemoData();
  console.log('Demo data removed.');
  process.exit(0);
}

const n = demoService.seedDemoData(config);
console.log(`Demo data added: ${n} transactions. Start the server with npm start.`);
