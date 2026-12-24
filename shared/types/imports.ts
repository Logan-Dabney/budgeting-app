// Importing transactions from a bank file (CSV, OFX or QFX), as POST /api/imports/preview and
// POST /api/imports take and send them (server/src/domains/transactions/import-service.ts).
// Shared by the server and the web app. Types only, no values: import them with `import type`.

import type { CategoryKind } from './categories.ts';

/** The kind of file transactions came from: CSV, or OFX (which covers QFX, Quicken's name for it). */
export type ImportFormat = 'csv' | 'ofx';

/** The order a CSV file writes its dates in: 2026-01-31, 1/31/2026 or 31/1/2026. */
export type ImportDateOrder = 'ymd' | 'mdy' | 'dmy';

/**
 * Which column of a CSV file holds what, counted from 0. Either `amount` (one column, signed)
 * or `debit` and `credit` (money out and money in, in two columns) is set.
 */
export type ImportColumnMap = {
  date: number;
  description: number;
  amount: number | null;
  debit: number | null;
  credit: number | null;
  dateOrder: ImportDateOrder;
  /** With one amount column: how money leaving the account is written. Most banks: 'negative'. */
  moneyOut: 'negative' | 'positive';
};

/**
 * What happens to a row: added; already in the app (imported before, or the same day and
 * amount); on or after the day the account's bank link starts (the link brings those in);
 * or no date or amount could be read from it.
 */
export type ImportRowStatus = 'new' | 'duplicate' | 'linked' | 'unreadable';

/** One row of the file, as the preview shows it. amount: positive = money out, as everywhere else. */
export type ImportPreviewRow = {
  /** Its line in the file, counted from 1 (for CSV, the header is line 1). */
  line: number;
  date: string | null;
  name: string;
  amount: number | null;
  status: ImportRowStatus;
};

/** What a file would add, before anything is saved. */
export type ImportPreview = {
  format: ImportFormat;
  /** CSV only: the header row, and the column map used (saved for the account, or guessed). */
  headers: string[] | null;
  columnMap: ImportColumnMap | null;
  /** The first day the account's bank link covers; rows from then on are left to the link. */
  linkedFrom: string | null;
  counts: Record<ImportRowStatus, number>;
  /** The rows, the ones that would be added first, at most 200. */
  rows: ImportPreviewRow[];
};

/** What an import saved. */
export type ImportResult = {
  added: number;
  counts: Record<ImportRowStatus, number>;
};

// ---- Another budgeting app's export (POST /api/imports/app/preview and POST /api/imports/app,
// server/src/domains/transactions/app-import-service.ts) ----

/** The budgeting apps whose exports the app reads. */
export type ImportApp = 'ynab' | 'mint' | 'actual';

/**
 * Where the transactions of one of the export's categories go: a category here; a new one with the
 * old name; left to your auto-rules (Uncategorized when none fits); or saved as hidden (only for
 * Mint's "Hide from Budgets & Trends").
 */
export type AppCategoryTarget =
  { to: 'category'; categoryId: number } | { to: 'new'; kind: CategoryKind } | { to: 'auto' } | { to: 'hidden' };

/** What you chose for an export. Whatever is left out goes where the app suggests. */
export type AppImportChoices = {
  dateOrder?: ImportDateOrder;
  /** By the account's name in the file; accountId null leaves that account out. */
  accounts?: { name: string; accountId: string | null }[];
  /** By the category's `key` in the preview. */
  categories?: { key: string; target: AppCategoryTarget }[];
};

/** As ImportRowStatus, or 'skipped': a starting balance, a balance adjustment or a $0 row. */
export type AppImportRowStatus = ImportRowStatus | 'skipped';

/** One account of the export. */
export type AppImportAccount = {
  name: string;
  /** How many transactions it has in the file. */
  transactions: number;
  /** Where they go; null: left out. */
  accountId: string | null;
  /** The first day that account's bank link covers; rows from then on are left to the link. */
  linkedFrom: string | null;
};

/** One category of the export, with new transactions in it. */
export type AppImportCategory = {
  key: string;
  name: string;
  /** The group it was in; null when the app has none (Mint). */
  group: string | null;
  /** true: money moved between accounts with no category in the file. */
  transfer: boolean;
  transactions: number;
  /** What a new category for it would be: income when more came in than went out. */
  kind: CategoryKind;
  /** null: you have to choose before importing. */
  target: AppCategoryTarget | null;
};

/** What an export would add, before anything is saved. */
export type AppImportPreview = {
  app: ImportApp;
  dateOrder: ImportDateOrder;
  accounts: AppImportAccount[];
  /** Your accounts that can take transactions; a linked one that hasn't synced yet can't. */
  into: { accountId: string; name: string; mask: string | null; needsSync: boolean }[];
  /** The most used first. */
  categories: AppImportCategory[];
  /** Over the accounts that aren't left out. */
  counts: Record<AppImportRowStatus, number>;
  /** The rows, the ones that would be added first, at most 200. account: its name in the file. */
  rows: (Omit<ImportPreviewRow, 'status'> & { status: AppImportRowStatus; account: string })[];
};

/** What importing an export saved. */
export type AppImportResult = {
  added: number;
  newCategories: number;
  counts: Record<AppImportRowStatus, number>;
};
