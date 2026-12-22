// Turns an encrypted backup (budget-....db.gz.enc) back into a database file.
// Usage: node scripts/restore-backup.js <backup file> <output .db file>
// Tries the passphrase in BACKUP_PASSPHRASE, and asks for it when that is empty or doesn't fit.
// This only writes the output file; the README says how to put it in place.
import 'dotenv/config';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { decryptBackup, WrongPassphraseError } from '../src/domains/backup/backup-service.ts';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('Usage: node scripts/restore-backup.js <backup file> <output .db file>');
  process.exit(1);
}
if (existsSync(output)) {
  console.error(`${output} already exists; pick a new name so nothing is overwritten.`);
  process.exit(1);
}
async function askPassphrase() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await new Promise((resolve, reject) => {
      // Input that ends without an answer (no terminal) would otherwise wait for ever.
      rl.once('close', () => reject(new Error('no passphrase was entered')));
      rl.question('Backup passphrase: ').then((answer) => resolve(answer.trim()), reject);
    });
  } finally {
    rl.close();
  }
}

// The passphrase may have been changed in the app since .env was written, or since this backup
// was made, so when .env's doesn't fit, ask.
async function openBackup(data) {
  const fromEnv = process.env.BACKUP_PASSPHRASE;
  if (fromEnv) {
    try {
      return decryptBackup(data, fromEnv);
    } catch (err) {
      if (!(err instanceof WrongPassphraseError)) throw err;
      console.error(`${err.message} (tried BACKUP_PASSPHRASE from .env).`);
    }
  }
  return decryptBackup(data, await askPassphrase());
}

try {
  const db = await openBackup(readFileSync(input));
  writeFileSync(output, db, { flag: 'wx' });
  console.log(`Wrote ${output} (${(db.length / 1024 / 1024).toFixed(1)} MB).`);
} catch (err) {
  console.error(`Couldn't restore: ${err.message}`);
  process.exit(1);
}
