// Fills the database with six months of made-up accounts and transactions,
// so the app can be tried before any real account is linked.
// Usage: npm run demo   (then npm start). Remove with: npm run demo -- --clear
// Or skip this and start the server with DEMO_MODE=true (see the README).
import { loadConfig } from '../src/config/config.ts';
import { openDatabase, dataFor } from '../src/db/index.ts';
import { seedDemo, clearDemo } from '../src/domains/demo/demo.ts';

const config = loadConfig();
const data = dataFor(openDatabase(config.databasePath));

if (process.argv.includes('--clear')) {
  clearDemo(data);
  console.log('Demo data removed.');
  process.exit(0);
}

const n = seedDemo(data, config);
console.log(`Demo data added: ${n} transactions. Start the server with npm start.`);
