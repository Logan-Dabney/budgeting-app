// What the alerts report returns (db/reports/alert-report.ts).
import type { TransactionRow, TransactionLineRow } from './transaction.ts';

/** A transaction line's category. */
export type LineCategory = { transaction_id: string; category_id: number | null };

/** A whole transaction with its category's name. */
export type ChargeWithCategory = TransactionRow & { category: string | null };

/** A spending line with its category's name. */
export type ExpenseLineWithCategory = TransactionLineRow & { category: string };
