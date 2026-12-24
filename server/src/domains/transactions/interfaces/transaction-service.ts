// Transactions: the Activity list, and changing one transaction's category, fund, note,
// name or hidden by hand.
// TransactionService (../transaction-service.ts) fills these.
import type { BulkChange, MonthToCheck } from '../../../../../shared/types/transactions.ts';
import type { ActivityQuery, ActivityItem, CategoryChange, FundChange, DetailsChange } from '../types/transaction.ts';

export interface IReadonlyTransactionService {
  /** The ones this person sees, newest first, at most `limit` (200 by default, 2000 at most), with splits, funds and tax tags. */
  getTransactions(query: ActivityQuery, viewerId: number): ActivityItem[];
  /** The month ('YYYY-MM') of the oldest transaction they see: `currentMonth` with none, and never later than it. */
  getFirstMonth(currentMonth: string, viewerId: number): string;
  /**
   * How many are for this person to check: last month and `currentMonth`, in that order, 0 included. Older ones are
   * never asked about.
   */
  getMonthsToCheck(currentMonth: string, viewerId: number): MonthToCheck[];
}

export interface ITransactionService extends IReadonlyTransactionService {
  /** category_id (null: back to automatic), remember (not for one only you see) and apply_past from the app. 404 or 400. */
  changeTransactionCategory(
    transactionId: string,
    body: Record<string, unknown> | undefined,
    today: string,
  ): CategoryChange;
  /** note, display_name (text or null) and hidden (true or false), each optional. 404 or 400. */
  changeTransactionDetails(transactionId: string, body: Record<string, unknown> | undefined): DetailsChange;
  /** fund_id (a fund, null or 'auto'), remember and apply_past from the app. 404 or 400. */
  changeTransactionFund(transactionId: string, body: Record<string, unknown> | undefined, today: string): FundChange;
  /**
   * The same change to several (`ids`, at most MAX_BULK_TRANSACTIONS): category_id, fund_id (null: no
   * fund), tax_tag ('none': not tax-related) and hidden, each optional, all saved together or not at
   * all. Split charges and ones someone owes you for keep their category and fund. 400.
   */
  changeTransactions(body: Record<string, unknown> | undefined, personId: number): BulkChange;
  /** Undo of changeTransactions: `transactions` is its `before`. Returns how many were put back. 400. */
  restoreTransactions(body: Record<string, unknown> | undefined, personId: number): { restored: number };
  /**
   * `transactions` (at most MAX_BULK_TRANSACTIONS): each one's category_id as you saw it when you said
   * it was right, or null to take that back. One the app has moved since stays to check. Changes no
   * category and makes no rule. Returns how many are still here. 400.
   */
  setCheckedCategories(body: Record<string, unknown> | undefined): { saved: number };
}
