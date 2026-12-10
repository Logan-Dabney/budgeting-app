// Taking your data out: transactions as CSV, everything as JSON. ExportService
// (../export-service.ts) fills these.
import type { DateRange, FullExport } from '../types/export.ts';

export interface IReadonlyExportService {
  /** Transactions in the range as a CSV file, one row per transaction or per part of a split one. */
  getTransactionsCsv(range: DateRange): string;
  /** Everything but secrets (no access tokens, keys, passkeys, sessions or receipt photos). */
  getFullExport(now: Date): FullExport;
}
