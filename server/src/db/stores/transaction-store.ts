// The transactions table, transaction_notes (your note and your name for a transaction) and
// tax_tags (the tax tag you set on it): each has one row per transaction with no id of its own,
// and can't exist without its transaction, so they share this store. Statements run inside whatever transaction the caller has open.
import { IMPORT_MATCH_DAYS } from '../../config/constants.ts';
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
  TransactionNote,
  ExistingTransaction,
  ImportedTransaction,
  ImportedTwinQuery,
} from '../types/transaction.ts';
import { IS_SHARED_TRANSACTION, SEES_TRANSACTION } from '../privacy-sql.ts';
import { BaseStore } from './base-store.ts';

export class TransactionStore extends BaseStore implements ITransactionStore {
  #exists = this.db.prepare<[transactionId: string]>('SELECT 1 FROM transactions WHERE transaction_id = ?');
  #byId = this.db.prepare<[transactionId: string], TransactionRow>(
    'SELECT * FROM transactions WHERE transaction_id = ?',
  );
  #firstDate = this.db.prepare<[], { d: string | null }>(`
      SELECT (SELECT date FROM shared_transactions ORDER BY date LIMIT 1) AS d`);
  #isShared = this.db.prepare<[transactionId: string]>('SELECT 1 FROM shared_transactions WHERE transaction_id = ?');
  #firstDateSeenBy = this.db.prepare<{ viewerId: number }, { d: string | null }>(`
      SELECT (SELECT t.date FROM transactions t JOIN accounts a USING (account_id) WHERE ${SEES_TRANSACTION}
        ORDER BY t.date LIMIT 1) AS d`);
  #between = this.db.prepare<{ from: string; to: string }, TransactionDay>(
    'SELECT transaction_id, date, amount, pending FROM shared_transactions WHERE date BETWEEN :from AND :to AND hidden = 0',
  );
  #all = this.db.prepare<[], TransactionRow>('SELECT * FROM shared_transactions');
  #notCategorizedByHand = this.db.prepare<[], CategorizeCandidate>(`
      SELECT transaction_id, date, amount, name, merchant_name, plaid_category_primary, plaid_category_detailed,
        category_id, category_source, ${IS_SHARED_TRANSACTION} AS shared
      FROM transactions t
      WHERE (category_source IS NULL OR category_source != 'user')
        AND (category_source IS NULL OR category_id IS NULL OR NOT EXISTS (SELECT 1 FROM transaction_splits s
          WHERE s.transaction_id = t.transaction_id AND s.owed_by IS NOT NULL))`);
  #categorizedByHand = this.db.prepare<[], HandPicked>(`
      SELECT transaction_id, date, amount, name, merchant_name FROM shared_transactions t
      WHERE category_source = 'user' AND NOT EXISTS (SELECT 1 FROM transaction_splits s
        WHERE s.transaction_id = t.transaction_id AND s.owed_by IS NOT NULL)`);
  #withoutHandPickedFund = this.db.prepare<[], FundCandidate>(`
      SELECT transaction_id, date, amount, name, merchant_name, fund_id, fund_source, ${IS_SHARED_TRANSACTION} AS shared
      FROM transactions t WHERE fund_source IS NULL OR fund_source = 'rule'`);
  #fundOf = this.db.prepare<[transactionId: string], TransactionFund>(
    'SELECT fund_id, fund_source FROM transactions WHERE transaction_id = ?',
  );
  // Keep our own category, fund, their sources, hidden and what you checked when Plaid updates a
  // transaction, so nothing the user picked is overwritten by a sync.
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
  #firstSyncedDate = this.db.prepare<[accountId: string], { d: string | null }>(
    'SELECT MIN(date) AS d FROM transactions WHERE account_id = ? AND import_source IS NULL',
  );
  #accountBetween = this.db.prepare<{ accountId: string; from: string; to: string }, ExistingTransaction>(`
      SELECT transaction_id, date, amount, name, import_source FROM transactions
      WHERE account_id = :accountId AND date BETWEEN :from AND :to`);
  // The imported row for a transaction a sync brings in: same account, same amount to the cent, at most
  // :days days apart. With a :name, only one whose name is in it or has it in its own (a bank adds a
  // city or a store number), the oldest first; without, the closest in date.
  #importedTwin = this.db.prepare<
    { accountId: string; date: string; amount: number; days: number; name: string | null },
    { transaction_id: string }
  >(`
      SELECT transaction_id FROM transactions
      WHERE account_id = :accountId AND import_source IS NOT NULL
        AND ROUND(amount * 100) = ROUND(:amount * 100)
        AND ABS(julianday(date) - julianday(:date)) <= :days
        AND (:name IS NULL OR (TRIM(name) != '' AND TRIM(:name) != ''
          AND (INSTR(LOWER(:name), LOWER(TRIM(name))) > 0 OR INSTR(LOWER(name), LOWER(TRIM(:name))) > 0)))
      ORDER BY CASE WHEN :name IS NOT NULL THEN date END, ABS(julianday(date) - julianday(:date)), transaction_id
      LIMIT 1`);
  #insertImported = this.db.prepare<ImportedTransaction>(`
      INSERT OR IGNORE INTO transactions (transaction_id, account_id, date, name, amount, pending, import_source)
      VALUES (:transaction_id, :account_id, :date, :name, :amount, 0, :import_source)`);
  #countSynced = this.db.prepare<[accountId: string], { n: number }>(
    'SELECT COUNT(*) AS n FROM transactions WHERE account_id = ? AND import_source IS NULL',
  );
  #deleteSynced = this.db.prepare<[accountId: string]>(
    'DELETE FROM transactions WHERE account_id = ? AND import_source IS NULL',
  );
  #delete = this.db.prepare<[transactionId: string]>('DELETE FROM transactions WHERE transaction_id = ?');
  #setHidden = this.db.prepare<{ transactionId: string; hidden: number }>(
    'UPDATE transactions SET hidden = :hidden WHERE transaction_id = :transactionId',
  );
  #noteOf = this.db.prepare<[transactionId: string], TransactionNote>(
    'SELECT note, display_name FROM transaction_notes WHERE transaction_id = ?',
  );
  #upsertNote = this.db.prepare<{ transactionId: string; note: string | null; displayName: string | null }>(`
      INSERT INTO transaction_notes (transaction_id, note, display_name) VALUES (:transactionId, :note, :displayName)
      ON CONFLICT(transaction_id) DO UPDATE SET note = excluded.note, display_name = excluded.display_name,
        updated_at = datetime('now')`);
  #deleteNote = this.db.prepare<[transactionId: string]>('DELETE FROM transaction_notes WHERE transaction_id = ?');
  #upsertTaxTag = this.db.prepare<{ transactionId: string; tag: string }>(`
      INSERT INTO tax_tags (transaction_id, tag) VALUES (:transactionId, :tag)
      ON CONFLICT(transaction_id) DO UPDATE SET tag = excluded.tag, updated_at = datetime('now')`);
  #taxTagOf = this.db.prepare<[transactionId: string], { tag: string }>(
    'SELECT tag FROM tax_tags WHERE transaction_id = ?',
  );
  #deleteTaxTag = this.db.prepare<[transactionId: string]>('DELETE FROM tax_tags WHERE transaction_id = ?');
  // A pending charge posted under a new id. What is already set on the posted one wins;
  // the pending one's fill the gaps.
  #carryHidden = this.db.prepare<{ pendingId: string; postedId: string }>(`
      UPDATE transactions
      SET hidden = MAX(hidden, COALESCE((SELECT hidden FROM transactions WHERE transaction_id = :pendingId), 0))
      WHERE transaction_id = :postedId`);
  // A tag already set on the posted one wins.
  #carryTaxTag = this.db.prepare<{ pendingId: string; postedId: string }>(`
      INSERT INTO tax_tags (transaction_id, tag)
        SELECT :postedId, tag FROM tax_tags WHERE transaction_id = :pendingId
      ON CONFLICT(transaction_id) DO NOTHING`);
  #carryNote = this.db.prepare<{ pendingId: string; postedId: string }>(`
      INSERT INTO transaction_notes (transaction_id, note, display_name)
        SELECT :postedId, note, display_name FROM transaction_notes WHERE transaction_id = :pendingId
      ON CONFLICT(transaction_id) DO UPDATE SET note = COALESCE(transaction_notes.note, excluded.note),
        display_name = COALESCE(transaction_notes.display_name, excluded.display_name),
        updated_at = datetime('now')`);
  // Only a category you picked: the rules sort the posted one again by themselves.
  #carryPickedCategory = this.db.prepare<{ pendingId: string; postedId: string }>(`
      UPDATE transactions SET category_id = pending.category_id, category_source = 'user'
      FROM (SELECT category_id FROM transactions
        WHERE transaction_id = :pendingId AND category_source = 'user' AND category_id IS NOT NULL) AS pending
      WHERE transaction_id = :postedId AND category_source IS NOT 'user'`);
  #carryChecked = this.db.prepare<{ pendingId: string; postedId: string }>(`
      UPDATE transactions SET checked_category_id = COALESCE(checked_category_id,
        (SELECT checked_category_id FROM transactions WHERE transaction_id = :pendingId))
      WHERE transaction_id = :postedId`);
  #carryStaysShared = this.db.prepare<{ pendingId: string; postedId: string }>(`
      UPDATE transactions SET stays_shared =
        MAX(stays_shared, COALESCE((SELECT stays_shared FROM transactions WHERE transaction_id = :pendingId), 0))
      WHERE transaction_id = :postedId`);
  // A payment linked to what it pays back was seen with it, also one of today: apart, it would count twice.
  #setStaysShared = this.db.prepare<{ accountId: string; before: string | null }>(`
      UPDATE transactions SET stays_shared = CASE WHEN :before IS NULL THEN 0 ELSE
        date < :before
        OR EXISTS (SELECT 1 FROM paybacks p WHERE p.transaction_id = transactions.transaction_id)
        OR EXISTS (SELECT 1 FROM transaction_splits s JOIN paybacks p ON p.split_id = s.id
          WHERE s.transaction_id = transactions.transaction_id AND p.transaction_id IS NOT NULL) END
      WHERE account_id = :accountId`);
  #keepShared = this.db.prepare<[accountId: string]>(`
      UPDATE transactions SET stays_shared = 1
      WHERE account_id = ? AND transaction_id IN (SELECT transaction_id FROM shared_costs)`);
  #keepSharedWith = this.db.prepare<{ personId: number }>(`
      UPDATE transactions SET stays_shared = 1
      WHERE transaction_id IN (SELECT transaction_id FROM shared_costs WHERE paid_by = :personId OR owed_by = :personId)
        AND account_id IN (SELECT account_id FROM accounts WHERE private_from IS NOT NULL)`);
  #heldFromTwins = this.db.prepare<[accountId: string], ImportedTwinQuery>(`
      SELECT transaction_id, account_id, date, amount, name FROM transactions t
      WHERE account_id = ? AND import_source IS NULL AND pending = 0 AND stays_shared = 0
        AND EXISTS (SELECT 1 FROM shared_transactions v WHERE v.account_id = t.account_id
          AND v.import_source IS NOT NULL AND ROUND(v.amount * 100) = ROUND(t.amount * 100)
          AND ABS(julianday(v.date) - julianday(t.date)) <= ${IMPORT_MATCH_DAYS})`);
  #anySharedOf = this.db.prepare<[accountId: string]>('SELECT 1 FROM shared_transactions WHERE account_id = ? LIMIT 1');
  // Its bank won't say any more whether a pending one posted.
  #moveShared = this.db.prepare<{ fromId: string; toId: string }>(
    'UPDATE transactions SET account_id = :toId, pending = 0 WHERE account_id = :fromId AND stays_shared = 1',
  );
  #setChecked = this.db.prepare<{ transactionId: string; categoryId: number | null }>(
    'UPDATE transactions SET checked_category_id = :categoryId WHERE transaction_id = :transactionId',
  );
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

  isSharedTransaction(transactionId: string): boolean {
    return Boolean(this.#isShared.get(transactionId));
  }

  getFirstSharedTransactionDate(): string | null {
    return this.#firstDate.getOrThrow().d;
  }

  getFirstTransactionDateSeenBy(viewerId: number): string | null {
    return this.#firstDateSeenBy.getOrThrow({ viewerId }).d;
  }

  getSharedTransactionsBetween(from: string, to: string): TransactionDay[] {
    return this.#between.all({ from, to });
  }

  getSharedTransactions(): TransactionRow[] {
    return this.#all.all();
  }

  getTransactionsWithoutHandPickedCategory(): CategorizeCandidate[] {
    return this.#notCategorizedByHand.all();
  }

  getSharedTransactionsWithHandPickedCategory(): HandPicked[] {
    return this.#categorizedByHand.all();
  }

  getTransactionsWithoutHandPickedFund(): FundCandidate[] {
    return this.#withoutHandPickedFund.all();
  }

  getFirstSyncedTransactionDate(accountId: string): string | null {
    return this.#firstSyncedDate.getOrThrow(accountId).d;
  }

  getAccountTransactionsBetween(accountId: string, from: string, to: string): ExistingTransaction[] {
    return this.#accountBetween.all({ accountId, from, to });
  }

  countSyncedTransactions(accountId: string): number {
    return this.#countSynced.getOrThrow(accountId).n;
  }

  deleteSyncedTransactions(accountId: string): void {
    this.#deleteSynced.run(accountId);
  }

  insertImportedTransaction(t: ImportedTransaction): void {
    this.#insertImported.run({
      transaction_id: t.transaction_id,
      account_id: t.account_id,
      date: t.date,
      name: t.name,
      amount: t.amount,
      import_source: t.import_source,
    });
  }

  getImportedTwinId(t: ImportedTwinQuery, { days, sameName }: { days: number; sameName: boolean }): string | undefined {
    return this.#importedTwin.get({
      accountId: t.account_id,
      date: t.date,
      amount: t.amount,
      days,
      name: sameName ? t.name : null,
    })?.transaction_id;
  }

  getTransactionFund(transactionId: string): TransactionFund | undefined {
    return this.#fundOf.get(transactionId);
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

  getTransactionNote(transactionId: string): TransactionNote | undefined {
    return this.#noteOf.get(transactionId);
  }

  getTransactionTaxTag(transactionId: string): string | null {
    return this.#taxTagOf.get(transactionId)?.tag ?? null;
  }

  setTransactionHidden(transactionId: string, hidden: boolean): void {
    this.#setHidden.run({ transactionId, hidden: hidden ? 1 : 0 });
  }

  setTransactionNote(transactionId: string, note: TransactionNote): void {
    if (note.note === null && note.display_name === null) {
      this.#deleteNote.run(transactionId);
    } else {
      this.#upsertNote.run({ transactionId, note: note.note, displayName: note.display_name });
    }
  }

  setTransactionTaxTag(transactionId: string, tag: string | null): void {
    if (tag === null) this.#deleteTaxTag.run(transactionId);
    else this.#upsertTaxTag.run({ transactionId, tag });
  }

  copyDetailsToPosted(pendingId: string, postedId: string): void {
    this.#carryHidden.run({ pendingId, postedId });
    this.#carryNote.run({ pendingId, postedId });
    this.#carryTaxTag.run({ pendingId, postedId });
    this.#carryPickedCategory.run({ pendingId, postedId });
    this.#carryChecked.run({ pendingId, postedId });
    this.#carryStaysShared.run({ pendingId, postedId });
  }

  setStaysShared(accountId: string, before: string | null): void {
    this.#setStaysShared.run({ accountId, before });
  }

  keepSharedChargesOf(accountId: string): void {
    this.#keepShared.run(accountId);
  }

  getTransactionsHeldFromTwins(accountId: string): ImportedTwinQuery[] {
    return this.#heldFromTwins.all(accountId);
  }

  keepTransactionsSharedWith(personId: number): void {
    this.#keepSharedWith.run({ personId });
  }

  hasSharedTransactionsOf(accountId: string): boolean {
    return Boolean(this.#anySharedOf.get(accountId));
  }

  moveSharedTransactions(fromId: string, toId: string): void {
    this.#moveShared.run({ fromId, toId });
  }

  setCheckedCategory(transactionId: string, categoryId: number | null): void {
    this.#setChecked.run({ transactionId, categoryId });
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
