// Importing transactions from a bank file (CSV, OFX or QFX) into an account.
import { api } from './client.ts';
import type { ImportColumnMap, ImportPreview, ImportResult } from '../../../shared/types/imports.ts';

const query = (accountId: string, columnMap: ImportColumnMap | null) =>
  `?account_id=${encodeURIComponent(accountId)}` +
  (columnMap ? `&column_map=${encodeURIComponent(JSON.stringify(columnMap))}` : '');

/** What the file would add, saving nothing. Without a column map the server uses the saved one or guesses. */
export const previewImport = (accountId: string, text: string, columnMap: ImportColumnMap | null) =>
  api(`/imports/preview${query(accountId, columnMap)}`, { method: 'POST', text }) as Promise<ImportPreview>;

export const importTransactions = (accountId: string, text: string, columnMap: ImportColumnMap | null) =>
  api(`/imports${query(accountId, columnMap)}`, { method: 'POST', text }) as Promise<ImportResult>;
