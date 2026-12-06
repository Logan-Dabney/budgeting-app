// Re-saves Plaid access tokens under the current ENCRYPTION_KEY, for when the old
// key was lost but you got the tokens back (for example from Plaid support).
// Each token is checked with Plaid, which says which saved connection it belongs to.
// Usage: node scripts/restore-tokens.js access-production-xxxx [access-production-yyyy ...]
// In Docker:  docker compose run --rm --no-deps budget node scripts/restore-tokens.js access-...
import { loadConfig } from '../src/config/config.ts';
import { openDatabase } from '../src/db/index.ts';
import { createPlaidClient, describePlaidError } from '../src/clients/plaid.ts';
import { encrypt } from '../src/utils/crypto.ts';

const tokens = process.argv.slice(2);
if (!tokens.length) {
  console.error('Usage: node scripts/restore-tokens.js <access_token> [more tokens...]');
  process.exit(1);
}
const config = loadConfig();
const db = openDatabase(config.databasePath);
const plaid = createPlaidClient(config);
const update = db.prepare('UPDATE items SET access_token_enc = ?, last_error = NULL WHERE item_id = ?');
let failed = 0;
for (const token of tokens) {
  const shown = `${token.slice(0, 18)}...`;
  try {
    const { data } = await plaid.itemGet({ access_token: token });
    const itemId = data.item.item_id;
    const row = db.prepare('SELECT institution_name FROM items WHERE item_id = ?').get(itemId);
    if (!row) {
      console.log(`${shown}: Plaid connection ${itemId} isn't in this database, skipped.`);
      continue;
    }
    update.run(encrypt(token, config.encryptionKey), itemId);
    console.log(`${shown}: restored ${row.institution_name || itemId}.`);
  } catch (err) {
    failed++;
    console.log(`${shown}: ${describePlaidError(err)}`);
  }
}
console.log('Done. Restart the server (docker compose restart budget) and tap Sync.');
process.exit(failed ? 1 : 0);
