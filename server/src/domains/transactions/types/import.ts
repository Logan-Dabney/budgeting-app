// The shapes ImportService (../import-service.ts) and the file readers (../import-files.ts)
// pass between them. What the app sends and gets back is in shared/types/imports.ts.

import type { ImportRowStatus } from '../../../../../shared/types/imports.ts';

/** One transaction read from a bank file, before it is checked against what's in the app. */
export type ParsedImportRow = {
  /** Its row in the file, counted from 1 (for CSV, the header is row 1). */
  line: number;
  /** YYYY-MM-DD; null when the date couldn't be read. */
  date: string | null;
  name: string;
  /** Positive = money out, as Plaid sends it; null when the amount couldn't be read. */
  amount: number | null;
  /** OFX only: the bank's own id for it (FITID), the same in every file the bank sends. */
  bankId: string | null;
};

/** An account that can take imported transactions. */
export type ImportableAccount = {
  accountId: string;
  name: string;
  mask: string | null;
  /** A linked account with nothing synced yet: it can't be imported into until it has. */
  needsSync: boolean;
};

/** What happens to each row given, in the same order. */
export type MarkedImportRows = {
  /** The first day the account's bank link covers; null for an account you added yourself. */
  linkedFrom: string | null;
  statuses: ImportRowStatus[];
};

/** A CSV file split into its header and the rows after it. */
export type CsvTable = {
  headers: string[];
  rows: { line: number; cells: string[] }[];
};
