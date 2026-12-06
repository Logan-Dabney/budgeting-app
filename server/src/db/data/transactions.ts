// Transactions and what hangs off them: split parts, receipt photos and your
// own tax tags. Each kind of caller gets its own part with only the columns it
// writes: a Plaid sync can't touch the category you picked, the category
// sorter can't touch funds, and so on. Statements run inside whatever
// transaction() the caller has open, as before.
import type { DatabaseSync } from 'node:sqlite';
import { row, rows } from '../rows.ts';

export type CategorySource = 'plaid' | 'rule' | 'user';
export type FundSource = 'rule' | 'user';

/** A transactions row, as SELECT * returns it. amount: positive = money leaving the account. */
export interface TransactionRow {
  transaction_id: string;
  account_id: string;
  date: string;
  authorized_date: string | null;
  name: string;
  merchant_name: string | null;
  amount: number;
  iso_currency_code: string | null;
  pending: number;
  plaid_category_primary: string | null;
  plaid_category_detailed: string | null;
  plaid_category_confidence: string | null;
  category_id: number | null;
  category_source: CategorySource | null;
  updated_at: string;
  fund_id: number | null;
  fund_source: FundSource | null;
}

/**
 * A transaction_lines row (the view in schema.ts): a transaction, or one part
 * of a split one with the part's amount, category and fund.
 */
export type TransactionLineRow = Omit<TransactionRow, 'category_source' | 'fund_source'> & {
  category_source: CategorySource | 'split' | null;
  /** null unless it's a part of a split transaction. */
  split_id: number | null;
  split_note: string | null;
  split_tax_tag: string | null;
  /** The whole transaction's amount. */
  total_amount: number;
};

/** Lookups by id. */
export interface TransactionLookups {
  exists(transactionId: string): boolean;
  /** Same as exists, returning the id (the check domains/funds/funds.ts has always made). */
  find(transactionId: string): { transaction_id: string } | undefined;
  byId(transactionId: string): TransactionRow | undefined;
  /** The row with its category's name, as the app shows it after an edit. */
  withCategory(transactionId: string): (TransactionRow & { category: string | null }) | undefined;
  amountOf(transactionId: string): { amount: number } | undefined;
  /** The oldest transaction's date, null when there are none. */
  firstDate(): string | null;
}

/** What a Plaid sync saves for one transaction: Plaid's own columns only. */
export interface SyncedTransaction {
  transaction_id: string;
  account_id: string;
  date: string;
  authorized_date: string | null;
  name: string;
  merchant_name: string | null;
  amount: number;
  iso_currency_code: string | null;
  pending: 0 | 1;
  plaid_category_primary: string | null;
  plaid_category_detailed: string | null;
  plaid_category_confidence: string | null;
}

/** Bank sync (domains/accounts/sync.ts). Never touches category, fund or anything else of yours. */
export interface PlaidSyncStore {
  /** Adds the transaction, or updates Plaid's columns and keeps your category and fund. */
  upsert(t: SyncedTransaction): void;
  remove(transactionId: string): void;
}

/** What the category sorter reads for each transaction it may re-sort. */
export interface CategorizeCandidate {
  transaction_id: string;
  date: string;
  amount: number;
  name: string;
  merchant_name: string | null;
  plaid_category_primary: string | null;
  plaid_category_detailed: string | null;
  category_id: number | null;
  category_source: CategorySource | null;
}

export type HandPicked = Pick<CategorizeCandidate, 'transaction_id' | 'date' | 'amount' | 'name' | 'merchant_name'>;

/** Categories: the sorter and rules (domains/transactions/categorize.ts) and your own pick (Activity). */
export interface CategorizeStore {
  /** Every transaction whose category you didn't pick by hand. */
  notPicked(): CategorizeCandidate[];
  set(categoryId: number | null, source: CategorySource, transactionId: string): void;
  /** Every transaction whose category you picked by hand. */
  pickedByHand(): HandPicked[];
  /** Hands one transaction back to automatic sorting. */
  release(transactionId: string): void;
  /** Hands back every transaction left without a category (its category was deleted). */
  releaseUncategorized(): void;
  /** Split parts left without a category go to Uncategorized. */
  splitsToUncategorized(): void;
  /** Your own pick from Activity. */
  pick(categoryId: number, transactionId: string): void;
  /** Other transactions the merchant's words match that sit in another category and weren't picked by hand. */
  countOthers(transactionId: string, categoryId: number, pattern: string): number;
}

export interface FundCandidate {
  transaction_id: string;
  date: string;
  amount: number;
  name: string;
  merchant_name: string | null;
  fund_id: number | null;
  fund_source: FundSource | null;
}

export interface TransactionFund {
  fund_id: number | null;
  fund_source: FundSource | null;
}

/** Sinking funds (domains/funds/funds.ts): which fund paid for a transaction. */
export interface FundAssignmentStore {
  /** Transactions from these funds go back to no source (before the funds are deleted). */
  releaseFrom(fundIds: number[]): void;
  /** Every transaction whose fund you didn't pick by hand. */
  notPicked(): FundCandidate[];
  set(fundId: number | null, source: FundSource | null, transactionId: string): void;
  /** Lets the rules choose again. */
  backToRules(transactionId: string): void;
  /** Your own pick. */
  pick(fundId: number | null, transactionId: string): void;
  fundOf(transactionId: string): TransactionFund | undefined;
  /** The fund you picked by hand, if you did. */
  pickedByHand(transactionId: string): TransactionFund | undefined;
  /** Sets the fund unless you picked one by hand. */
  carry(fundId: number | null, source: FundSource | null, transactionId: string): void;
  countIn(fundId: number | 'auto' | null): number;
}

/** One part of a split, with its category's name and kind. */
export interface SplitPart {
  id: number;
  category_id: number | null;
  category: string | null;
  category_kind: string | null;
  amount: number;
  note: string | null;
  tax_tag: string | null;
  fund_id: number | null;
}

/** Split transactions (domains/transactions/splits.ts). */
export interface SplitsStore {
  /** The parts of one transaction, in order. */
  forTransaction(transactionId: string): SplitPart[];
  /** The parts of many transactions, in order, each with its transaction_id. */
  forTransactions(transactionIds: string[]): (SplitPart & { transaction_id: string })[];
  clear(transactionId: string): void;
  insert(
    transactionId: string,
    categoryId: number,
    amount: number,
    note: string | null,
    taxTag: string | null,
    fundId: number | null,
    sortOrder: number,
  ): void;
  /** Returns how many parts changed (0 if the part isn't on that transaction). */
  setTaxTag(tag: string | null, splitId: number, transactionId: string): number;
  /** Moves a pending charge's split to its posted transaction, unless that one has its own. */
  carryToPosted(postedId: string, pendingId: string): void;
  /** Split transactions whose parts don't add up to their amount any more. */
  unbalanced(): { transaction_id: string; amount: number }[];
  amounts(transactionId: string): { id: number; amount: number }[];
  setAmount(amount: number, splitId: number): void;
}

export interface ReceiptInfo {
  id: number;
  transaction_id: string;
  mime: string;
  bytes: number;
  created_at: string;
}

/** Receipt photos (domains/transactions/receipts.ts). */
export interface ReceiptsStore {
  list(transactionId: string): ReceiptInfo[];
  count(transactionId: string): number;
  /** Returns the new receipt's id. */
  insert(transactionId: string, mime: string, bytes: number, data: Uint8Array): number;
  info(id: number): ReceiptInfo | undefined;
  photo(id: number): { id: number; mime: string; data: Uint8Array } | undefined;
  /** False if there was no such receipt. */
  remove(id: number): boolean;
  /** Moves every photo from one transaction to another. */
  move(toId: string, fromId: string): void;
}

/** Your own tax tags (domains/taxes/taxes.ts). */
export interface TaxTagsStore {
  /** Back to the app's guess. */
  clear(transactionId: string): void;
  set(transactionId: string, tag: string): void;
}

/** Made-up transactions for demo mode (domains/demo/demo.ts). */
export interface DemoTransactionsStore {
  insert(
    transactionId: string,
    accountId: string,
    date: string,
    name: string,
    merchantName: string | null,
    amount: number,
    plaidPrimary: string,
    plaidDetailed: string,
  ): void;
  /** The two newest Target runs, moved to a category by hand. */
  pickLatestTarget(categoryId: number): void;
}

export function transactionsData(db: DatabaseSync) {
  const exists = db.prepare('SELECT 1 FROM transactions WHERE transaction_id = ?');
  const find = db.prepare('SELECT transaction_id FROM transactions WHERE transaction_id = ?');
  const byId = db.prepare('SELECT * FROM transactions WHERE transaction_id = ?');
  const withCategory = db.prepare(`
        SELECT t.*, c.name AS category FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
        WHERE transaction_id = ?`);
  const amountOf = db.prepare('SELECT amount FROM transactions WHERE transaction_id = ?');
  const firstDate = db.prepare('SELECT MIN(date) AS d FROM transactions');

  // Keep our own category and its source when Plaid updates a transaction,
  // so a category the user picked is never overwritten by a sync.
  const syncUpsert = db.prepare(`
    INSERT INTO transactions (transaction_id, account_id, date, authorized_date, name, merchant_name,
      amount, iso_currency_code, pending, plaid_category_primary, plaid_category_detailed,
      plaid_category_confidence, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(transaction_id) DO UPDATE SET
      account_id = excluded.account_id, date = excluded.date, authorized_date = excluded.authorized_date,
      name = excluded.name, merchant_name = excluded.merchant_name, amount = excluded.amount,
      iso_currency_code = excluded.iso_currency_code, pending = excluded.pending,
      plaid_category_primary = excluded.plaid_category_primary,
      plaid_category_detailed = excluded.plaid_category_detailed,
      plaid_category_confidence = excluded.plaid_category_confidence,
      updated_at = excluded.updated_at`);
  const syncRemove = db.prepare('DELETE FROM transactions WHERE transaction_id = ?');

  const categoryNotPicked = db.prepare(`
    SELECT transaction_id, date, amount, name, merchant_name, plaid_category_primary, plaid_category_detailed,
      category_id, category_source
    FROM transactions WHERE category_source IS NULL OR category_source != 'user'`);
  const categorySet = db.prepare(
    'UPDATE transactions SET category_id = ?, category_source = ? WHERE transaction_id = ?',
  );
  const categoryPickedByHand = db.prepare(`SELECT transaction_id, date, amount, name, merchant_name FROM transactions
    WHERE category_source = 'user'`);
  const categoryRelease = db.prepare('UPDATE transactions SET category_source = NULL WHERE transaction_id = ?');
  const categoryReleaseUncategorized = db.prepare(
    'UPDATE transactions SET category_source = NULL WHERE category_id IS NULL',
  );
  const splitsToUncategorized =
    db.prepare(`UPDATE transaction_splits SET category_id = (SELECT id FROM categories WHERE name = 'Uncategorized')
      WHERE category_id IS NULL`);
  const categoryPick = db.prepare(
    "UPDATE transactions SET category_id = ?, category_source = 'user' WHERE transaction_id = ?",
  );
  const categoryOthers = db.prepare(`SELECT COUNT(*) AS n FROM transactions
            WHERE transaction_id != ? AND category_source IS NOT 'user' AND (category_id IS NOT ?)
              AND instr(lower(COALESCE(merchant_name, '') || ' ' || name), lower(?)) > 0`);

  const fundRelease = db.prepare(
    'UPDATE transactions SET fund_source = NULL WHERE fund_id IN (SELECT value FROM json_each(?))',
  );
  const fundNotPicked = db.prepare(`SELECT transaction_id, date, amount, name, merchant_name, fund_id, fund_source
    FROM transactions WHERE fund_source IS NULL OR fund_source = 'rule'`);
  const fundSet = db.prepare('UPDATE transactions SET fund_id = ?, fund_source = ? WHERE transaction_id = ?');
  const fundBackToRules = db.prepare(
    'UPDATE transactions SET fund_id = NULL, fund_source = NULL WHERE transaction_id = ?',
  );
  const fundPick = db.prepare("UPDATE transactions SET fund_id = ?, fund_source = 'user' WHERE transaction_id = ?");
  const fundOf = db.prepare('SELECT fund_id, fund_source FROM transactions WHERE transaction_id = ?');
  const fundPickedByHand = db.prepare(
    "SELECT fund_id, fund_source FROM transactions WHERE transaction_id = ? AND fund_source = 'user'",
  );
  const fundCarry = db.prepare(
    "UPDATE transactions SET fund_id = ?, fund_source = ? WHERE transaction_id = ? AND fund_source IS NOT 'user'",
  );
  const fundCount = db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE fund_id IS ?');

  const splitsOf = db.prepare(`
    SELECT s.id, s.category_id, c.name AS category, c.kind AS category_kind, s.amount, s.note, s.tax_tag, s.fund_id
    FROM transaction_splits s LEFT JOIN categories c ON c.id = s.category_id
    WHERE s.transaction_id = ? ORDER BY s.sort_order, s.id`);
  const splitsOfMany = db.prepare(`
    SELECT s.transaction_id, s.id, s.category_id, c.name AS category, c.kind AS category_kind, s.amount, s.note, s.tax_tag, s.fund_id
    FROM transaction_splits s LEFT JOIN categories c ON c.id = s.category_id
    WHERE s.transaction_id IN (SELECT value FROM json_each(?)) ORDER BY s.sort_order, s.id`);
  const splitsClear = db.prepare('DELETE FROM transaction_splits WHERE transaction_id = ?');
  const splitsInsert =
    db.prepare(`INSERT INTO transaction_splits (transaction_id, category_id, amount, note, tax_tag, fund_id, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const splitsTaxTag = db.prepare('UPDATE transaction_splits SET tax_tag = ? WHERE id = ? AND transaction_id = ?');
  const splitsMove = db.prepare(`UPDATE transaction_splits SET transaction_id = ?
    WHERE transaction_id = ? AND NOT EXISTS (SELECT 1 FROM transaction_splits WHERE transaction_id = ?)`);
  const splitsUnbalanced = db.prepare(`
    SELECT t.transaction_id, t.amount FROM transactions t JOIN transaction_splits s USING (transaction_id)
    GROUP BY t.transaction_id HAVING ROUND(SUM(s.amount) * 100) != ROUND(t.amount * 100)`);
  const splitsAmounts = db.prepare(
    'SELECT id, amount FROM transaction_splits WHERE transaction_id = ? ORDER BY sort_order, id',
  );
  const splitsSetAmount = db.prepare('UPDATE transaction_splits SET amount = ? WHERE id = ?');

  const receiptsList = db.prepare(`
    SELECT id, transaction_id, mime, bytes, created_at FROM receipts
    WHERE transaction_id = ? ORDER BY id`);
  const receiptsCount = db.prepare('SELECT COUNT(*) AS n FROM receipts WHERE transaction_id = ?');
  const receiptsInsert = db.prepare(`
    INSERT INTO receipts (transaction_id, mime, bytes, data) VALUES (?, ?, ?, ?) RETURNING id`);
  const receiptsInfo = db.prepare('SELECT id, transaction_id, mime, bytes, created_at FROM receipts WHERE id = ?');
  const receiptsPhoto = db.prepare('SELECT id, mime, data FROM receipts WHERE id = ?');
  const receiptsRemove = db.prepare('DELETE FROM receipts WHERE id = ?');
  const receiptsMove = db.prepare('UPDATE receipts SET transaction_id = ? WHERE transaction_id = ?');

  const taxTagsClear = db.prepare('DELETE FROM tax_tags WHERE transaction_id = ?');
  const taxTagsSet = db.prepare(
    `INSERT INTO tax_tags (transaction_id, tag) VALUES (?, ?)
    ON CONFLICT(transaction_id) DO UPDATE SET tag = excluded.tag, updated_at = datetime('now')`,
  );

  const demoInsert =
    db.prepare(`INSERT INTO transactions (transaction_id, account_id, date, name, merchant_name, amount,
      iso_currency_code, plaid_category_primary, plaid_category_detailed) VALUES (?, ?, ?, ?, ?, ?, 'USD', ?, ?)`);
  const demoPickTarget = db.prepare(
    `UPDATE transactions SET category_id = ?, category_source = 'user' WHERE transaction_id IN
        (SELECT transaction_id FROM transactions WHERE merchant_name = 'Target' ORDER BY date DESC LIMIT 2)`,
  );

  return {
    read: {
      exists: (id) => Boolean(exists.get(id)),
      find: (id) => row<{ transaction_id: string }>(find.get(id)),
      byId: (id) => row<TransactionRow>(byId.get(id)),
      withCategory: (id) => row<TransactionRow & { category: string | null }>(withCategory.get(id)),
      amountOf: (id) => row<{ amount: number }>(amountOf.get(id)),
      firstDate: () => firstDate.get().d as string | null,
    },
    sync: {
      upsert(t) {
        syncUpsert.run(
          t.transaction_id,
          t.account_id,
          t.date,
          t.authorized_date,
          t.name,
          t.merchant_name,
          t.amount,
          t.iso_currency_code,
          t.pending,
          t.plaid_category_primary,
          t.plaid_category_detailed,
          t.plaid_category_confidence,
        );
      },
      remove: (id) => void syncRemove.run(id),
    },
    categorize: {
      notPicked: () => rows<CategorizeCandidate>(categoryNotPicked.all()),
      set: (categoryId, source, id) => void categorySet.run(categoryId, source, id),
      pickedByHand: () => rows<HandPicked>(categoryPickedByHand.all()),
      release: (id) => void categoryRelease.run(id),
      releaseUncategorized: () => void categoryReleaseUncategorized.run(),
      splitsToUncategorized: () => void splitsToUncategorized.run(),
      pick: (categoryId, id) => void categoryPick.run(categoryId, id),
      countOthers: (id, categoryId, pattern) => categoryOthers.get(id, categoryId, pattern).n as number,
    },
    funds: {
      releaseFrom: (fundIds) => void fundRelease.run(JSON.stringify(fundIds)),
      notPicked: () => rows<FundCandidate>(fundNotPicked.all()),
      set: (fundId, source, id) => void fundSet.run(fundId, source, id),
      backToRules: (id) => void fundBackToRules.run(id),
      pick: (fundId, id) => void fundPick.run(fundId, id),
      fundOf: (id) => row<TransactionFund>(fundOf.get(id)),
      pickedByHand: (id) => row<TransactionFund>(fundPickedByHand.get(id)),
      carry: (fundId, source, id) => void fundCarry.run(fundId, source, id),
      countIn: (fundId) => fundCount.get(fundId).n as number,
    },
    splits: {
      forTransaction: (id) => rows<SplitPart>(splitsOf.all(id)),
      forTransactions: (ids) => rows<SplitPart & { transaction_id: string }>(splitsOfMany.all(JSON.stringify(ids))),
      clear: (id) => void splitsClear.run(id),
      insert(id, categoryId, amount, note, taxTag, fundId, sortOrder) {
        splitsInsert.run(id, categoryId, amount, note, taxTag, fundId, sortOrder);
      },
      setTaxTag: (tag, splitId, id) => Number(splitsTaxTag.run(tag, splitId, id).changes),
      carryToPosted: (postedId, pendingId) => void splitsMove.run(postedId, pendingId, postedId),
      unbalanced: () => rows<{ transaction_id: string; amount: number }>(splitsUnbalanced.all()),
      amounts: (id) => rows<{ id: number; amount: number }>(splitsAmounts.all(id)),
      setAmount: (amount, splitId) => void splitsSetAmount.run(amount, splitId),
    },
    receipts: {
      list: (id) => rows<ReceiptInfo>(receiptsList.all(id)),
      count: (id) => receiptsCount.get(id).n as number,
      insert: (id, mime, bytes, data) => receiptsInsert.get(id, mime, bytes, data).id as number,
      info: (id) => row<ReceiptInfo>(receiptsInfo.get(id)),
      photo: (id) => row<{ id: number; mime: string; data: Uint8Array }>(receiptsPhoto.get(id)),
      remove: (id) => receiptsRemove.run(id).changes > 0,
      move: (toId, fromId) => void receiptsMove.run(toId, fromId),
    },
    taxTags: {
      clear: (id) => void taxTagsClear.run(id),
      set: (id, tag) => void taxTagsSet.run(id, tag),
    },
    demo: {
      insert(id, accountId, date, name, merchantName, amount, plaidPrimary, plaidDetailed) {
        demoInsert.run(id, accountId, date, name, merchantName, amount, plaidPrimary, plaidDetailed);
      },
      pickLatestTarget: (categoryId) => void demoPickTarget.run(categoryId),
    },
  } satisfies {
    read: TransactionLookups;
    sync: PlaidSyncStore;
    categorize: CategorizeStore;
    funds: FundAssignmentStore;
    splits: SplitsStore;
    receipts: ReceiptsStore;
    taxTags: TaxTagsStore;
    demo: DemoTransactionsStore;
  };
}
