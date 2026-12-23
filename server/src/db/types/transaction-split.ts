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
  /** Who owes you this part; null when it is yours. */
  owed_by: string | null;
};

/** A part as it is stored. */
export type TransactionSplitRow = Omit<NewTransactionSplit, 'category_id'> & {
  id: number;
  /** null only while its category is being deleted. */
  category_id: number | null;
  /** The day you stopped expecting it back; null while you still do. */
  owed_closed_on: string | null;
};

/** What an edit can change on a part. */
export type TransactionSplitEdit = Omit<NewTransactionSplit, 'transaction_id'> & { id: number };
