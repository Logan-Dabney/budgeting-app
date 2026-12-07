// Transactions: the Activity list, and changing one transaction's category or fund by hand.
// TransactionService (../transaction-service.ts) fills these.
import type { ActivityQuery, ActivityItem, CategoryChange, FundChange } from '../types/transaction.ts';

export interface IReadonlyTransactionService {
  /** Newest first, at most `limit` (200 by default, 2000 at most), with splits, funds and tax tags. */
  getTransactions(query?: ActivityQuery): ActivityItem[];
}

export interface ITransactionService extends IReadonlyTransactionService {
  /** category_id (null: back to automatic), remember and apply_past from the app. 404 or 400. */
  changeTransactionCategory(
    transactionId: string,
    body: Record<string, unknown> | undefined,
    today: string,
  ): CategoryChange;
  /** fund_id (a fund, null or 'auto'), remember and apply_past from the app. 404 or 400. */
  changeTransactionFund(transactionId: string, body: Record<string, unknown> | undefined, today: string): FundChange;
}
