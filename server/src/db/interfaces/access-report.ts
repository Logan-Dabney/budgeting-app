// What a person may open and change by id (domains/household/access-service.ts). An id that isn't there
// answers false, like one they may not see.
export interface IReadonlyAccessReport {
  seesAccount(accountId: string, viewerId: number): boolean;
  seesTransaction(transactionId: string, viewerId: number): boolean;
  /** A deleted photo too: Undo can bring it back. */
  seesReceipt(receiptId: number, viewerId: number): boolean;
  seesSplit(splitId: number, viewerId: number): boolean;
  /** Both the charge and the payment. */
  seesPayback(paybackId: number, viewerId: number): boolean;
  seesLink(itemId: string, viewerId: number): boolean;
}
