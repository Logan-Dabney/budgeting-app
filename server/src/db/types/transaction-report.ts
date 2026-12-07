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
};

/** A split transaction whose parts no longer add up. */
export type UnbalancedSplit = { transaction_id: string; amount: number };
