// Receipt photos attached to transactions. The phone shrinks each photo to a
// JPEG before uploading (see web/src/receipts.js); the server checks it really
// is an image and keeps it in the database, so it lives in the same Docker
// volume as everything else and `npm run backup` copies it too.
import { HttpError } from './errors.js';

export const MAX_RECEIPT_BYTES = 3 * 1024 * 1024; // a shrunk photo is ~200-500 KB
export const MAX_RECEIPTS_PER_TRANSACTION = 10;
export const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// What the file's first bytes say it is, or null if it isn't an image we take.
export function sniffImageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export function listReceipts(db, transactionId) {
  return db
    .prepare(
      `
    SELECT id, transaction_id, mime, bytes, created_at FROM receipts
    WHERE transaction_id = ? ORDER BY id`,
    )
    .all(transactionId);
}

export function addReceipt(db, transactionId, buf) {
  const fail = (status, message) => new HttpError(status, message);
  if (!db.prepare('SELECT 1 FROM transactions WHERE transaction_id = ?').get(transactionId)) {
    throw fail(404, 'Transaction not found');
  }
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw fail(400, 'No photo was sent');
  if (buf.length > MAX_RECEIPT_BYTES) throw fail(413, 'That photo is too large');
  const mime = sniffImageType(buf);
  if (!mime) throw fail(415, 'That file is not a JPEG, PNG or WebP photo');
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM receipts WHERE transaction_id = ?').get(transactionId);
  if (n >= MAX_RECEIPTS_PER_TRANSACTION) {
    throw fail(400, `A transaction can have up to ${MAX_RECEIPTS_PER_TRANSACTION} photos`);
  }
  const { id } = db
    .prepare(
      `
    INSERT INTO receipts (transaction_id, mime, bytes, data) VALUES (?, ?, ?, ?) RETURNING id`,
    )
    .get(transactionId, mime, buf.length, buf);
  return db.prepare('SELECT id, transaction_id, mime, bytes, created_at FROM receipts WHERE id = ?').get(id);
}

export function getReceipt(db, id) {
  return db.prepare('SELECT id, mime, data FROM receipts WHERE id = ?').get(Number(id));
}

export function deleteReceipt(db, id) {
  return db.prepare('DELETE FROM receipts WHERE id = ?').run(Number(id)).changes > 0;
}

// Plaid replaces a pending transaction with a new, posted one (new id, with
// pending_transaction_id pointing back). Move its photos across before the
// pending one is deleted, so they aren't lost.
export function carryReceiptsToPosted(db, plaidTransactions) {
  const move = db.prepare('UPDATE receipts SET transaction_id = ? WHERE transaction_id = ?');
  for (const t of plaidTransactions) {
    if (t.pending_transaction_id && t.pending_transaction_id !== t.transaction_id) {
      move.run(t.transaction_id, t.pending_transaction_id);
    }
  }
}
