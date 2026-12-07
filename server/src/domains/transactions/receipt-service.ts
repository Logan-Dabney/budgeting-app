// Receipt photos attached to transactions. The phone shrinks each photo to a
// JPEG before uploading (see web/src/receipts.js); the server checks it really
// is an image and keeps it in the database, so it lives in the same Docker
// volume as everything else and `npm run backup` copies it too. A transaction's
// photos and one photo are read straight from the receipt store.
import { HttpError } from '../../utils/http-errors.ts';
import type { Data } from '../../db/index.ts';
import type { IReceiptStore } from '../../db/interfaces/receipt-store.ts';
import type { IReadonlyTransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { IReceiptService } from './interfaces/receipt-service.ts';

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

export class ReceiptService implements IReceiptService {
  #receiptStore: IReceiptStore;
  #readonlyTransactionStore: IReadonlyTransactionStore;

  constructor({
    receiptStore,
    readonlyTransactionStore,
  }: {
    receiptStore: IReceiptStore;
    readonlyTransactionStore: IReadonlyTransactionStore;
  }) {
    this.#receiptStore = receiptStore;
    this.#readonlyTransactionStore = readonlyTransactionStore;
  }

  addReceipt(transactionId, buf) {
    const fail = (status, message) => new HttpError(status, message);
    const receipts = this.#receiptStore;
    if (!this.#readonlyTransactionStore.hasTransaction(transactionId)) {
      throw fail(404, 'Transaction not found');
    }
    if (!Buffer.isBuffer(buf) || buf.length === 0) throw fail(400, 'No photo was sent');
    if (buf.length > MAX_RECEIPT_BYTES) throw fail(413, 'That photo is too large');
    const mime = sniffImageType(buf);
    if (!mime) throw fail(415, 'That file is not a JPEG, PNG or WebP photo');
    const n = receipts.countReceiptsForTransaction(transactionId);
    if (n >= MAX_RECEIPTS_PER_TRANSACTION) {
      throw fail(400, `A transaction can have up to ${MAX_RECEIPTS_PER_TRANSACTION} photos`);
    }
    const id = receipts.insertReceipt({ transaction_id: transactionId, mime, bytes: buf.length, data: buf });
    return receipts.getReceiptById(id);
  }

  // Routes will only get read-only stores (PR 14), so this plain delete comes through here.
  deleteReceipt(id) {
    return this.#receiptStore.deleteReceipt(Number(id));
  }

  // Plaid replaces a pending transaction with a new, posted one (new id, with
  // pending_transaction_id pointing back). Move its photos across before the
  // pending one is deleted, so they aren't lost.
  carryReceiptsToPosted(plaidTransactions): void {
    for (const t of plaidTransactions) {
      if (t.pending_transaction_id && t.pending_transaction_id !== t.transaction_id) {
        this.#receiptStore.moveReceipts(t.pending_transaction_id, t.transaction_id);
      }
    }
  }
}

/**
 * Temporary, until follow-up PR 13: sync still takes the `data` bag, so it builds the receipt
 * service from it for the call. The services the server runs are built once in wiring.ts.
 */
export function buildLegacyReceiptService(data: Data): ReceiptService {
  return new ReceiptService({ receiptStore: data.receipts, readonlyTransactionStore: data.transactions });
}
