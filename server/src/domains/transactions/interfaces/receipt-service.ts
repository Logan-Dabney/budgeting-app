// Saving and deleting receipt photos, and keeping them after a sync. ReceiptService
// (../receipt-service.ts) fills this. It only writes, so it has one interface; a
// transaction's photos and one photo are read from the receipt store.
import type { ReceiptInfo } from '../../../db/types/receipt.ts';

export interface IReceiptService {
  /**
   * Saves a JPEG, PNG or WebP photo for the transaction; returns it without the photo.
   * 404 unknown transaction, 400 no photo or too many, 413 too large, 415 not an image.
   */
  addReceipt(transactionId: string, photo: Buffer | null): ReceiptInfo;
  /** Deletes it in a way Undo can reverse for RECEIPT_UNDO_MINUTES. False if there was no such receipt. */
  deleteReceipt(id: unknown, now?: Date): boolean;
  /** Undo: puts a deleted photo back. False if it isn't deleted, or was purged. */
  restoreReceipt(id: unknown, now?: Date): boolean;
  /** Removes for good the photos deleted more than RECEIPT_UNDO_MINUTES ago. Returns how many. */
  purgeDeletedReceipts(now?: Date): number;
  /** After a sync: a pending charge that posted under a new id keeps its photos. */
  carryReceiptsToPosted(plaidTransactions: { transaction_id: string; pending_transaction_id?: string | null }[]): void;
}
