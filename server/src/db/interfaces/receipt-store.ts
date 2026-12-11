// The receipts table: receipt photos (domains/transactions/receipt-service.ts).
import type { ReceiptInfo, ReceiptPhoto, NewReceipt } from '../types/receipt.ts';

// Reads leave out photos marked deleted (waiting on Undo).
export interface IReadonlyReceiptStore {
  /** The transaction's receipts, oldest first, without their photos. */
  getReceiptsForTransaction(transactionId: string): ReceiptInfo[];
  countReceiptsForTransaction(transactionId: string): number;
  getReceiptById(id: number): ReceiptInfo | undefined;
  getReceiptPhoto(id: number): ReceiptPhoto | undefined;
}

export interface IReceiptStore extends IReadonlyReceiptStore {
  /** Returns the new receipt's id. */
  insertReceipt(receipt: NewReceipt): number;
  /** Marks it deleted at `at` (SQLite datetime, UTC); it can be restored until purged. False if there was none. */
  markReceiptDeleted(id: number, at: string): boolean;
  /** The transaction of a photo marked deleted (and not purged yet). */
  getDeletedReceiptTransaction(id: number): string | undefined;
  /** Undoes markReceiptDeleted. False if it wasn't deleted, or is gone. */
  restoreReceipt(id: number): boolean;
  /** Removes for good the photos marked deleted at or before `before`. Returns how many. */
  purgeDeletedReceipts(before: string): number;
  /** Moves every photo from one transaction to another. */
  moveReceipts(fromTransactionId: string, toTransactionId: string): void;
}
