// Rows of the simplefin_moved_transactions table.

/** A transaction from before its account came back under new ids, and its own new id once it has come. */
export type SimplefinMovedTransactionRow = {
  transaction_id: string;
  new_id: string | null;
  /** 1 when only the day and amount matched, not the description. */
  by_day_only: number;
};

/** A transaction that came again. */
export type MovedTransactionMatch = { transaction_id: string; new_id: string; by_day_only: boolean };
