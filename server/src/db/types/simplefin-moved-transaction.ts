// Rows of the simplefin_moved_transactions table.

/** A transaction from before its account came back under new ids, and its own new id once it has come. */
export type SimplefinMovedTransactionRow = { transaction_id: string; new_id: string | null };
