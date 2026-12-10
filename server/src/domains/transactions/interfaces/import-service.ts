// Importing transactions from a bank file into an account. ImportService (../import-service.ts)
// fills this. Both methods take the request's values unchecked and check them.
import type { ImportPreview, ImportResult } from '../../../../../shared/types/imports.ts';

export interface IImportService {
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
