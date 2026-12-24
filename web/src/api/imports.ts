// Importing transactions from a bank file (CSV, OFX or QFX) into an account, or from another
// budgeting app's export.
import { api } from './client.ts';
import type {
  AppImportChoices,
  AppImportPreview,
  AppImportResult,
  ImportColumnMap,
  ImportPreview,
  ImportResult,
} from '../../../shared/types/imports.ts';

const query = (accountId: string, columnMap: ImportColumnMap | null) =>
  `?account_id=${encodeURIComponent(accountId)}` +
  (columnMap ? `&column_map=${encodeURIComponent(JSON.stringify(columnMap))}` : '');

/** What the file would add, saving nothing. Without a column map the server uses the saved one or guesses. */
export const previewImport = (accountId: string, text: string, columnMap: ImportColumnMap | null) =>
  api(`/imports/preview${query(accountId, columnMap)}`, { method: 'POST', text }) as Promise<ImportPreview>;

export const importTransactions = (accountId: string, text: string, columnMap: ImportColumnMap | null) =>
  api(`/imports${query(accountId, columnMap)}`, { method: 'POST', text }) as Promise<ImportResult>;

// Sent as text, so it isn't held to the server's JSON size limit.
const appImportBody = (text: string, choices: AppImportChoices) => JSON.stringify({ text, choices });

/** What an export from YNAB, Mint or Actual would add, saving nothing; null for any other file. */
export const previewAppImport = (text: string, choices: AppImportChoices) =>
  api('/imports/app/preview', {
    method: 'POST',
    text: appImportBody(text, choices),
  }) as Promise<AppImportPreview | null>;

export const importAppTransactions = (text: string, choices: AppImportChoices) =>
  api('/imports/app', { method: 'POST', text: appImportBody(text, choices) }) as Promise<AppImportResult>;
