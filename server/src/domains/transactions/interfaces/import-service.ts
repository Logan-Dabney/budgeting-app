// Importing transactions from a bank file into an account. ImportService (../import-service.ts)
// fills this. previewImport and importTransactions take the request's values unchecked and check them.
import type { ImportSource } from '../../../db/types/transaction.ts';
import type { ImportableAccount, MarkedImportRows, ParsedImportRow } from '../types/import.ts';
import type { ImportPreview, ImportResult } from '../../../../../shared/types/imports.ts';

export interface IReadonlyImportService {
  /** The bank accounts and cards transactions can be imported into. */
  getImportableAccountsByName(): ImportableAccount[];
  /**
   * What would happen to rows read from another app's export if they went into this account: the
   * same checks as a bank file's. 404 unknown account, 400 one that can't take imports.
   */
  markAccountRows(accountId: unknown, rows: ParsedImportRow[], source: ImportSource): MarkedImportRows;
}

export interface IImportService extends IReadonlyImportService {
  /**
   * What the file would add to the account, saving nothing. columnMap (CSV only) is the
   * layout to read it with; without one, the account's saved layout or a guess.
   * 404 unknown account, 400 an account that can't take imports or a file that can't be read.
   */
  previewImport(accountId: unknown, text: unknown, columnMap: unknown): ImportPreview;
  /**
   * Adds the file's new rows (the ones previewImport marks 'new'), sorts them with your rules,
   * and saves the CSV layout for the account's next file. All in one database transaction.
   */
  importTransactions(accountId: unknown, text: unknown, columnMap: unknown): ImportResult;
}
