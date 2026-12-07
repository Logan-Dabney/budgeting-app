// Rows of the receipts table: receipt photos attached to transactions.

/** A receipt without its photo. */
export type ReceiptInfo = {
  id: number;
  transaction_id: string;
  mime: string;
  bytes: number;
  created_at: string;
};

/** A receipt's photo. */
export type ReceiptPhoto = { id: number; mime: string; data: Uint8Array };

/** A new receipt: the columns the caller fills in. */
export type NewReceipt = { transaction_id: string; mime: string; bytes: number; data: Uint8Array };
