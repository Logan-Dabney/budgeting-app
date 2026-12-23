// Rows of the paybacks table: money that paid an owed part back.

export type PaybackRow = {
  id: number;
  split_id: number;
  /** The money that came in; null for cash. */
  transaction_id: string | null;
  amount: number;
  /** For cash only: a transaction has its own date. */
  paid_on: string | null;
};

export type NewPayback = Omit<PaybackRow, 'id'>;
