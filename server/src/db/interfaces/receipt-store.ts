// The receipts table: receipt photos (domains/transactions/receipt-service.ts).
import type { ReceiptInfo, ReceiptPhoto, NewReceipt } from '../types/receipt.ts';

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
  /** False if there was no such receipt. */
  deleteReceipt(id: number): boolean;
  /** Moves every photo from one transaction to another. */
  moveReceipts(fromTransactionId: string, toTransactionId: string): void;
}
