// Receipt photos attached to transactions. The phone shrinks each photo to a
// JPEG before uploading (see web/src/receipts.js); the server checks it really
// is an image and keeps it in the database, so it lives in the same Docker
// volume as everything else and `npm run backup` copies it too. A transaction's
// photos and one photo are read straight from the receipt store.
import { HttpError, badRequest, notFound } from '../../utils/http-errors.ts';
import type { IReceiptStore } from '../../db/interfaces/receipt-store.ts';
import type { ReceiptInfo } from '../../db/types/receipt.ts';
import type { IReadonlyTransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { IReceiptService } from './interfaces/receipt-service.ts';
import { RECEIPT_UNDO_MINUTES } from '../../config/constants.ts';
import { sqliteUtcTime } from '../../utils/dates.ts';
import type { IReadonlyDateService } from '../dates/interfaces/date-service.ts';

export const MAX_RECEIPT_BYTES = 3 * 1024 * 1024; // a shrunk photo is ~200-500 KB
export const MAX_RECEIPTS_PER_TRANSACTION = 10;
export const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// What the file's first bytes say it is, or null if it isn't an image we take.
export function sniffImageType(buf: Buffer | null | undefined): string | null {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export class ReceiptService implements IReceiptService {
  #receiptStore: IReceiptStore;
  #readonlyTransactionStore: IReadonlyTransactionStore;
  #dateService: IReadonlyDateService;

  constructor({
    receiptStore,
    readonlyTransactionStore,
    dateService,
  }: {
    receiptStore: IReceiptStore;
    readonlyTransactionStore: IReadonlyTransactionStore;
    dateService: IReadonlyDateService;
  }) {
    this.#receiptStore = receiptStore;
    this.#readonlyTransactionStore = readonlyTransactionStore;
    this.#dateService = dateService;
  }

  addReceipt(transactionId: string, buf: Buffer | null): ReceiptInfo {
    const receipts = this.#receiptStore;
    if (!this.#readonlyTransactionStore.hasTransaction(transactionId)) {
      throw notFound('Transaction not found');
    }
    if (!Buffer.isBuffer(buf) || buf.length === 0) throw badRequest('No photo was sent');
    if (buf.length > MAX_RECEIPT_BYTES) throw new HttpError(413, 'That photo is too large');
    const mime = sniffImageType(buf);
    if (!mime) throw new HttpError(415, 'That file is not a JPEG, PNG or WebP photo');
    const n = receipts.countReceiptsForTransaction(transactionId);
    if (n >= MAX_RECEIPTS_PER_TRANSACTION) {
      throw badRequest(`A transaction can have up to ${MAX_RECEIPTS_PER_TRANSACTION} photos`);
    }
    const id = receipts.insertReceipt({ transaction_id: transactionId, mime, bytes: buf.length, data: buf });
    return receipts.getReceiptById(id)!; // the row just inserted
  }

  // A delete can be undone for RECEIPT_UNDO_MINUTES: the photo is only marked deleted, and
  // photos marked longer ago than that are removed for good now.
  deleteReceipt(id: unknown): boolean {
    this.purgeDeletedReceipts();
    return this.#receiptStore.markReceiptDeleted(Number(id), sqliteUtcTime(this.#dateService.getNow()));
  }

  restoreReceipt(id: unknown): boolean {
    // Past the Undo window it is gone, even if the scheduler hasn't purged it yet.
    this.purgeDeletedReceipts();
    // Photos added since the delete may have used its place.
    const deleted = this.#receiptStore.getDeletedReceiptTransaction(Number(id));
    if (deleted && this.#receiptStore.countReceiptsForTransaction(deleted) >= MAX_RECEIPTS_PER_TRANSACTION) {
      throw badRequest(`A transaction can have up to ${MAX_RECEIPTS_PER_TRANSACTION} photos`);
    }
    return this.#receiptStore.restoreReceipt(Number(id));
  }

  purgeDeletedReceipts(): number {
    return this.#receiptStore.purgeDeletedReceipts(
      sqliteUtcTime(new Date(this.#dateService.getNow().getTime() - RECEIPT_UNDO_MINUTES * 60_000)),
    );
  }

  // Plaid replaces a pending transaction with a new, posted one (new id, with
  // pending_transaction_id pointing back). Move its photos across before the
  // pending one is deleted, so they aren't lost.
  carryReceiptsToPosted(plaidTransactions: { transaction_id: string; pending_transaction_id?: string | null }[]): void {
    for (const t of plaidTransactions) {
      if (t.pending_transaction_id && t.pending_transaction_id !== t.transaction_id) {
        this.#receiptStore.moveReceipts(t.pending_transaction_id, t.transaction_id);
      }
    }
  }
}
