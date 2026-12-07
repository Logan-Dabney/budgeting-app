// Rows of the transaction_splits table: the parts of a split transaction.

/** A new part: every column but its id. */
export type NewTransactionSplit = {
  transaction_id: string;
  category_id: number;
  amount: number;
  note: string | null;
  tax_tag: string | null;
  fund_id: number | null;
  sort_order: number;
};

/** A part's id and amount (for re-scaling a split). */
export type TransactionSplitAmount = { id: number; amount: number };
