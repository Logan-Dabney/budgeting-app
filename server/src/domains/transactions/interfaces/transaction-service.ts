// Transactions: the Activity list, and changing one transaction's category or fund by hand.
// TransactionService (../transaction-service.ts) fills these.
import type { ActivityRow } from '../../../db/types/activity-report.ts';
import type { TransactionWithCategory, SplitPart } from '../../../db/types/transaction-report.ts';
import type { TransactionFund } from '../../../db/types/transaction.ts';

/** The Activity list's query string. */
export type ActivityQuery = {
  from?: string;
  to?: string;
  account_id?: string;
  limit?: number | string;
  category_id?: number | string;
  q?: string;
};

/** A row of the list, with what getTransactions fills in. */
export type ActivityItem = ActivityRow & {
  fund?: string | null;
  tax_tag_source?: string;
  tax_tag_set?: string | null;
  splits?: unknown[];
  category_amount?: number;
};

/** A transaction after its category changed, with the rule made or the rule offered. */
export type CategoryChange = Partial<TransactionWithCategory> & {
  splits: SplitPart[];
  rule: { id: number; pattern: string; recategorized: number } | null;
  offer: { pattern: string; category_id: number; others: number } | null;
};

/** A transaction's fund after it changed, with the rule made or changed. */
export type FundChange = { transaction_id: string; fund: string | null } & Partial<TransactionFund> & {
    rule: { id: number; pattern: string; moved: number } | null;
  };

export interface IReadonlyTransactionService {
  /** Newest first, at most `limit` (200 by default, 2000 at most), with splits, funds and tax tags. */
  getTransactions(query?: ActivityQuery): ActivityItem[];
}

export interface ITransactionService extends IReadonlyTransactionService {
  /** category_id (null: back to automatic), remember and apply_past from the app. 404 or 400. */
  changeTransactionCategory(transactionId: string, body: unknown, today: string): CategoryChange;
  /** fund_id (a fund, null or 'auto'), remember and apply_past from the app. 404 or 400. */
  changeTransactionFund(transactionId: string, body: unknown, today: string): FundChange;
}
