// Importing transactions from a bank file (CSV, OFX or QFX), as POST /api/imports/preview and
// POST /api/imports take and send them (server/src/domains/transactions/import-service.ts).
// Shared by the server and the web app. Types only, no values: import them with `import type`.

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
