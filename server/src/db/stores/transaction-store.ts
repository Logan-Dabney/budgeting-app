// The transactions table. Statements run inside whatever transaction the caller has open.
import type { ITransactionStore } from '../interfaces/transaction-store.ts';
import type {
  TransactionRow,
  SyncedTransaction,
  CategorySource,
  FundSource,
  CategorizeCandidate,
  HandPicked,
  FundCandidate,
  TransactionFund,
  TransactionDay,
  TransactionDetails,
} from '../types/transaction.ts';
import { BaseStore } from './base-store.ts';

export class TransactionStore extends BaseStore implements ITransactionStore {
  #exists = this.db.prepare<[transactionId: string]>('SELECT 1 FROM transactions WHERE transaction_id = ?');
  #byId = this.db.prepare<[transactionId: string], TransactionRow>(
    'SELECT * FROM transactions WHERE transaction_id = ?',
  );
  #firstDate = this.db.prepare<[], { d: string | null }>('SELECT MIN(date) AS d FROM transactions');
  #between = this.db.prepare<{ from: string; to: string }, TransactionDay>(
    'SELECT transaction_id, date, amount, pending FROM transactions WHERE date BETWEEN :from AND :to AND hidden = 0',
  );
  #all = this.db.prepare<[], TransactionRow>('SELECT * FROM transactions');
  #notCategorizedByHand = this.db.prepare<[], CategorizeCandidate>(`
      SELECT transaction_id, date, amount, name, merchant_name, plaid_category_primary, plaid_category_detailed,
        category_id, category_source
      FROM transactions WHERE category_source IS NULL OR category_source != 'user'`);
  #categorizedByHand = this.db.prepare<[], HandPicked>(`
      SELECT transaction_id, date, amount, name, merchant_name FROM transactions
      WHERE category_source = 'user'`);
  #countOthers = this.db.prepare<{ transactionId: string; categoryId: number; pattern: string }, { n: number }>(`
      SELECT COUNT(*) AS n FROM transactions
      WHERE transaction_id != :transactionId AND category_source IS NOT 'user' AND (category_id IS NOT :categoryId)
        AND instr(lower(COALESCE(merchant_name, '') || ' ' || name), lower(:pattern)) > 0`);
  #withoutHandPickedFund = this.db.prepare<[], FundCandidate>(`
      SELECT transaction_id, date, amount, name, merchant_name, fund_id, fund_source
      FROM transactions WHERE fund_source IS NULL OR fund_source = 'rule'`);
  #fundOf = this.db.prepare<[transactionId: string], TransactionFund>(
    'SELECT fund_id, fund_source FROM transactions WHERE transaction_id = ?',
  );
  #countInFund = this.db.prepare<[fundId: number | null], { n: number }>(
    'SELECT COUNT(*) AS n FROM transactions WHERE fund_id IS ?',
  );
  // Keep our own category, fund, their sources, note, name and hidden when Plaid
  // updates a transaction, so nothing the user picked is overwritten by a sync.
  #upsertSynced = this.db.prepare<SyncedTransaction>(`
      INSERT INTO transactions (transaction_id, account_id, date, authorized_date, name, merchant_name,
        amount, iso_currency_code, pending, plaid_category_primary, plaid_category_detailed,
        plaid_category_confidence, updated_at)
      VALUES (:transaction_id, :account_id, :date, :authorized_date, :name, :merchant_name,
        :amount, :iso_currency_code, :pending, :plaid_category_primary, :plaid_category_detailed,
        :plaid_category_confidence, datetime('now'))
      ON CONFLICT(transaction_id) DO UPDATE SET
        account_id = excluded.account_id, date = excluded.date, authorized_date = excluded.authorized_date,
        name = excluded.name, merchant_name = excluded.merchant_name, amount = excluded.amount,
        iso_currency_code = excluded.iso_currency_code, pending = excluded.pending,
        plaid_category_primary = excluded.plaid_category_primary,
        plaid_category_detailed = excluded.plaid_category_detailed,
        plaid_category_confidence = excluded.plaid_category_confidence,
        updated_at = excluded.updated_at`);
  #delete = this.db.prepare<[transactionId: string]>('DELETE FROM transactions WHERE transaction_id = ?');
  #setDetails = this.db.prepare<{
    transactionId: string;
    note: string | null;
    displayName: string | null;
    hidden: number;
  }>(
    `UPDATE transactions SET note = :note, display_name = :displayName, hidden = :hidden
        WHERE transaction_id = :transactionId`,
  );
  // Details already set on the posted one win; the pending one's fill the gaps.
  #carryDetails = this.db.prepare<{ pendingId: string; postedId: string }>(`
      UPDATE transactions SET note = COALESCE(transactions.note, p.note),
        display_name = COALESCE(transactions.display_name, p.display_name),
        hidden = MAX(transactions.hidden, p.hidden)
      FROM (SELECT note, display_name, hidden FROM transactions WHERE transaction_id = :pendingId) AS p
      WHERE transactions.transaction_id = :postedId`);
  #setCategory = this.db.prepare<{ transactionId: string; categoryId: number | null; source: CategorySource }>(
    'UPDATE transactions SET category_id = :categoryId, category_source = :source WHERE transaction_id = :transactionId',
  );
  #releaseCategory = this.db.prepare<[transactionId: string]>(
    'UPDATE transactions SET category_source = NULL WHERE transaction_id = ?',
  );
  #releaseWithoutCategory = this.db.prepare('UPDATE transactions SET category_source = NULL WHERE category_id IS NULL');
  // The fund ids arrive as one JSON list.
  #releaseFundsFrom = this.db.prepare<[fundIds: string]>(
    'UPDATE transactions SET fund_source = NULL WHERE fund_id IN (SELECT value FROM json_each(?))',
  );
  #setFund = this.db.prepare<{ transactionId: string; fundId: number | null; source: FundSource | null }>(
    'UPDATE transactions SET fund_id = :fundId, fund_source = :source WHERE transaction_id = :transactionId',
  );
  #setFundUnlessPicked = this.db.prepare<{
    transactionId: string;
    fundId: number | null;
    source: FundSource | null;
  }>(`UPDATE transactions SET fund_id = :fundId, fund_source = :source
        WHERE transaction_id = :transactionId AND fund_source IS NOT 'user'`);

  hasTransaction(transactionId: string): boolean {
    return Boolean(this.#exists.get(transactionId));
  }

  getTransactionById(transactionId: string): TransactionRow | undefined {
    return this.#byId.get(transactionId);
  }

  getFirstTransactionDate(): string | null {
    return this.#firstDate.getOrThrow().d;
  }

  getTransactionsBetween(from: string, to: string): TransactionDay[] {
    return this.#between.all({ from, to });
  }

  getAllTransactions(): TransactionRow[] {
    return this.#all.all();
  }

  getTransactionsWithoutHandPickedCategory(): CategorizeCandidate[] {
    return this.#notCategorizedByHand.all();
  }

  getTransactionsWithHandPickedCategory(): HandPicked[] {
    return this.#categorizedByHand.all();
  }

  countOtherMatchingTransactions(transactionId: string, categoryId: number, pattern: string): number {
    return this.#countOthers.getOrThrow({ transactionId, categoryId, pattern }).n;
  }

  getTransactionsWithoutHandPickedFund(): FundCandidate[] {
    return this.#withoutHandPickedFund.all();
  }

  getTransactionFund(transactionId: string): TransactionFund | undefined {
    return this.#fundOf.get(transactionId);
  }

  countTransactionsInFund(fundId: number | null): number {
    return this.#countInFund.getOrThrow(fundId).n;
  }

  upsertSyncedTransaction(transaction: SyncedTransaction): void {
    this.#upsertSynced.run({
      transaction_id: transaction.transaction_id,
      account_id: transaction.account_id,
      date: transaction.date,
      authorized_date: transaction.authorized_date,
      name: transaction.name,
      merchant_name: transaction.merchant_name,
      amount: transaction.amount,
      iso_currency_code: transaction.iso_currency_code,
      pending: transaction.pending,
      plaid_category_primary: transaction.plaid_category_primary,
      plaid_category_detailed: transaction.plaid_category_detailed,
      plaid_category_confidence: transaction.plaid_category_confidence,
    });
  }

  deleteTransaction(transactionId: string): void {
    this.#delete.run(transactionId);
  }

  setTransactionDetails(transactionId: string, details: TransactionDetails): void {
    this.#setDetails.run({
      transactionId,
      note: details.note,
      displayName: details.display_name,
      hidden: details.hidden,
    });
  }

  copyDetailsToPosted(pendingId: string, postedId: string): void {
    this.#carryDetails.run({ pendingId, postedId });
  }

  setTransactionCategory(transactionId: string, categoryId: number | null, source: CategorySource): void {
    this.#setCategory.run({ transactionId, categoryId, source });
  }

  releaseCategoryPick(transactionId: string): void {
    this.#releaseCategory.run(transactionId);
  }

  releaseCategoryPicksWithoutCategory(): void {
    this.#releaseWithoutCategory.run();
  }

  clearFundSourcesForFunds(fundIds: number[]): void {
    this.#releaseFundsFrom.run(JSON.stringify(fundIds));
  }

  setTransactionFund(transactionId: string, fundId: number | null, source: FundSource | null): void {
    this.#setFund.run({ transactionId, fundId, source });
  }

  setTransactionFundUnlessPickedByHand(transactionId: string, fundId: number | null, source: FundSource | null): void {
    this.#setFundUnlessPicked.run({ transactionId, fundId, source });
  }
}
