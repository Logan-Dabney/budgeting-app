// Taking your data out: transactions as CSV, everything as JSON. ExportService
// (../export-service.ts) fills these.
import type { DateRange, FullExport } from '../types/export.ts';

export interface IReadonlyExportService {
  /** The transactions this person sees in the range, as a CSV file, one row per transaction or per part of a split one. */
  getTransactionsCsv(range: DateRange, viewerId: number): string;
  /** Everything this person sees but secrets (no access tokens, keys, passkeys, sessions or receipt photos). */
  getFullExport(viewerId: number): FullExport;
}
