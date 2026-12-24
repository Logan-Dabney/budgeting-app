// Importing another budgeting app's export (YNAB, Mint or Actual): every account at once, with
// its categories. AppImportService (../app-import-service.ts) fills this. Both methods take the
// request's values unchecked and check them.
import type { AppImportPreview, AppImportResult } from '../../../../../shared/types/imports.ts';

export interface IAppImportService {
  /**
   * What the export would add, saving nothing. choices (AppImportChoices) is what you chose so far;
   * the rest is suggested. Null when the file isn't an export from an app this knows. 400 for a
   * choice that can't be, or a file that can't be read.
   */
  previewAppImport(text: unknown, choices: unknown): AppImportPreview | null;
  /**
   * Adds the export's new transactions with their categories, splits and notes, then sorts the ones
   * left to your rules. All in one database transaction. 400 as previewAppImport, or while a category
   * still needs a choice.
   */
  importAppTransactions(text: unknown, choices: unknown): AppImportResult;
}
