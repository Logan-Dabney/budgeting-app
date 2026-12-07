// The transactions table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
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
} from '../types/transaction.ts';
import { Statement } from '../statement.ts';

export class TransactionStore implements ITransactionStore {
  #exists: Statement<[transactionId: string]>;
  #byId: Statement<[transactionId: string], TransactionRow>;
  #firstDate: Statement<[], { d: string | null }>;
  #between: Statement<{ from: string; to: string }, TransactionDay>;
  #all: Statement<[], TransactionRow>;
  #notCategorizedByHand: Statement<[], CategorizeCandidate>;
  #categorizedByHand: Statement<[], HandPicked>;
  #countOthers: Statement<{ transactionId: string; categoryId: number; pattern: string }, { n: number }>;
  #withoutHandPickedFund: Statement<[], FundCandidate>;
  #fundOf: Statement<[transactionId: string], TransactionFund>;
  #countInFund: Statement<[fundId: number | null], { n: number }>;
  #upsertSynced: Statement<SyncedTransaction>;
  #delete: Statement<[transactionId: string]>;
  #setCategory: Statement<{ transactionId: string; categoryId: number | null; source: CategorySource }>;
  #releaseCategory: Statement<[transactionId: string]>;
  #releaseWithoutCategory: Statement;
  #releaseFundsFrom: Statement<[fundIds: string]>;
  #setFund: Statement<{ transactionId: string; fundId: number | null; source: FundSource | null }>;
  #setFundUnlessPicked: Statement<{ transactionId: string; fundId: number | null; source: FundSource | null }>;

  constructor(db: DatabaseSync) {
    this.#exists = new Statement(db, 'SELECT 1 FROM transactions WHERE transaction_id = ?');
    this.#byId = new Statement(db, 'SELECT * FROM transactions WHERE transaction_id = ?');
    this.#firstDate = new Statement(db, 'SELECT MIN(date) AS d FROM transactions');
    this.#between = new Statement(
      db,
      'SELECT transaction_id, date, amount, pending FROM transactions WHERE date BETWEEN :from AND :to',
    );
    this.#all = new Statement(db, 'SELECT * FROM transactions');
    this.#notCategorizedByHand = new Statement(
      db,
      `
      SELECT transaction_id, date, amount, name, merchant_name, plaid_category_primary, plaid_category_detailed,
        category_id, category_source
      FROM transactions WHERE category_source IS NULL OR category_source != 'user'`,
    );
    this.#categorizedByHand = new Statement(
      db,
      `
      SELECT transaction_id, date, amount, name, merchant_name FROM transactions
      WHERE category_source = 'user'`,
    );
    this.#countOthers = new Statement(
      db,
      `
      SELECT COUNT(*) AS n FROM transactions
      WHERE transaction_id != :transactionId AND category_source IS NOT 'user' AND (category_id IS NOT :categoryId)
        AND instr(lower(COALESCE(merchant_name, '') || ' ' || name), lower(:pattern)) > 0`,
    );
    this.#withoutHandPickedFund = new Statement(
      db,
      `
      SELECT transaction_id, date, amount, name, merchant_name, fund_id, fund_source
      FROM transactions WHERE fund_source IS NULL OR fund_source = 'rule'`,
    );
    this.#fundOf = new Statement(db, 'SELECT fund_id, fund_source FROM transactions WHERE transaction_id = ?');
    this.#countInFund = new Statement(db, 'SELECT COUNT(*) AS n FROM transactions WHERE fund_id IS ?');

    // Keep our own category, fund and their sources when Plaid updates a
    // transaction, so a category the user picked is never overwritten by a sync.
    this.#upsertSynced = new Statement(
      db,
      `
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
        updated_at = excluded.updated_at`,
    );
    this.#delete = new Statement(db, 'DELETE FROM transactions WHERE transaction_id = ?');
    this.#setCategory = new Statement(
      db,
      'UPDATE transactions SET category_id = :categoryId, category_source = :source WHERE transaction_id = :transactionId',
    );
    this.#releaseCategory = new Statement(
      db,
      'UPDATE transactions SET category_source = NULL WHERE transaction_id = ?',
    );
    this.#releaseWithoutCategory = new Statement(
      db,
      'UPDATE transactions SET category_source = NULL WHERE category_id IS NULL',
    );
    // The fund ids arrive as one JSON list.
    this.#releaseFundsFrom = new Statement(
      db,
      'UPDATE transactions SET fund_source = NULL WHERE fund_id IN (SELECT value FROM json_each(?))',
    );
    this.#setFund = new Statement(
      db,
      'UPDATE transactions SET fund_id = :fundId, fund_source = :source WHERE transaction_id = :transactionId',
    );
    this.#setFundUnlessPicked = new Statement(
      db,
      `UPDATE transactions SET fund_id = :fundId, fund_source = :source
        WHERE transaction_id = :transactionId AND fund_source IS NOT 'user'`,
    );
  }

  hasTransaction(transactionId: string): boolean {
    return Boolean(this.#exists.get(transactionId));
  }

  getTransactionById(transactionId: string): TransactionRow | undefined {
    return this.#byId.get(transactionId);
  }

  getFirstTransactionDate(): string | null {
    return this.#firstDate.get().d;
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
    return this.#countOthers.get({ transactionId, categoryId, pattern }).n;
  }

  getTransactionsWithoutHandPickedFund(): FundCandidate[] {
    return this.#withoutHandPickedFund.all();
  }

  getTransactionFund(transactionId: string): TransactionFund | undefined {
    return this.#fundOf.get(transactionId);
  }

  countTransactionsInFund(fundId: number | null): number {
    return this.#countInFund.get(fundId).n;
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
