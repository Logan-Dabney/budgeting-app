// Turns an encrypted backup (budget-....db.gz.enc) back into a database file.
// Usage: node scripts/restore-backup.js <backup file> <output .db file>
// Reads the passphrase from BACKUP_PASSPHRASE, or asks for it.
// This only writes the output file; the README says how to put it in place.
import 'dotenv/config';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { decryptBackup } from '../src/domains/backup/backup-service.ts';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('Usage: node scripts/restore-backup.js <backup file> <output .db file>');
  process.exit(1);
}
if (existsSync(output)) {
  console.error(`${output} already exists; pick a new name so nothing is overwritten.`);
  process.exit(1);
}
let passphrase = process.env.BACKUP_PASSPHRASE;
if (!passphrase) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  passphrase = (await rl.question('Backup passphrase: ')).trim();
  rl.close();
}
try {
  const db = decryptBackup(readFileSync(input), passphrase);
  writeFileSync(output, db, { flag: 'wx' });
  console.log(`Wrote ${output} (${(db.length / 1024 / 1024).toFixed(1)} MB).`);
} catch (err) {
  console.error(`Couldn't restore: ${err.message}`);
  process.exit(1);
}
