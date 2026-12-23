// What the transactions report returns (db/reports/transaction-report.ts).
import type { TransactionRow, TransactionLineRow } from './transaction.ts';

/** A spending line (a transaction, or one part of a split one) with its category's name. */
export type ExpenseLineWithCategory = TransactionLineRow & { category: string };

/** A transaction with its category's name. */
export type TransactionWithCategory = TransactionRow & { category: string | null };

/** One part of a split, with its category's name and kind. */
export type SplitPart = {
  id: number;
  category_id: number | null;
  category: string | null;
  category_kind: string | null;
  amount: number;
  note: string | null;
  tax_tag: string | null;
  fund_id: number | null;
  /** Who owes you this part; null when it is yours. */
  owed_by: string | null;
  /** The day you stopped expecting it back; null while you still do. */
  owed_closed_on: string | null;
  /** What was paid back on it so far. */
  paid_back: number;
  /** How much of it counts as your spending: 0 while someone owes it to you. */
  counted: number;
};

/** A split transaction whose parts no longer add up. */
export type UnbalancedSplit = { transaction_id: string; amount: number };

/** A pending charge from a bank sync, to find which posted one took its place. */
export type PendingCharge = Pick<
  TransactionRow,
  'transaction_id' | 'date' | 'authorized_date' | 'amount' | 'name' | 'pending'
> & {
  /** 1 when you set something on it: category, fund, hidden, note, name, split, receipt or tax tag. */
  edited: number;
};

/** A transaction from before its account got new ids, and its own new id once it has come again. */
export type MovedTransaction = Pick<TransactionRow, 'transaction_id' | 'date' | 'amount' | 'name'> & {
  new_id: string | null;
  by_day_only: number;
};
