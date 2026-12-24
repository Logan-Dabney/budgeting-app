// Taking your data out (issue #137): a CSV of transactions for any dates, and a full export of
// everything as JSON, a backup you can read without the app. What is never exported is decided
// in the export report (db/reports/export-report.ts).
import { EXPORT_FORMAT, EXPORT_FORMAT_VERSION } from '../../config/constants.ts';
import { VERSION } from '../../config/version.ts';
import { formatCsv } from '../../utils/csv.ts';
import type { CsvCell } from '../../utils/csv.ts';
import type { IReadonlyExportReport } from '../../db/interfaces/export-report.ts';
import type { IReadonlyExportService } from './interfaces/export-service.ts';
import type { DateRange, FullExport } from './types/export.ts';
import type { IReadonlyDateService } from '../dates/interfaces/date-service.ts';

const CSV_HEADER: CsvCell[] = [
  'Date',
  'Account',
  'Name',
  'Your name',
  'Merchant',
  'Amount (money out is positive)',
  'Category',
  'Fund',
  'Split part',
  'Transaction total',
  'Owed by',
  'Split note',
  'Tax tag',
  'Pending',
  'Hidden',
  'Note',
  'Transaction ID',
];

const yes = (flag: number): string => (flag ? 'yes' : '');

export class ExportService implements IReadonlyExportService {
  #exportReport: IReadonlyExportReport;
  #dateService: IReadonlyDateService;

  constructor({
    exportReport,
    dateService,
  }: {
    exportReport: IReadonlyExportReport;
    dateService: IReadonlyDateService;
  }) {
    this.#exportReport = exportReport;
    this.#dateService = dateService;
  }

  getTransactionsCsv({ from, to }: DateRange, viewerId: number): string {
    const lines = this.#exportReport.getTransactionLinesOldestFirst(from, to, viewerId);
    return formatCsv([
      CSV_HEADER,
      ...lines.map((l): CsvCell[] => [
        l.date,
        l.account_name,
        l.name,
        l.display_name,
        l.merchant_name,
        l.amount,
        l.category_name,
        l.fund_name,
        l.split_part ? `${l.split_part} of ${l.split_parts}` : null,
        l.total_amount,
        l.owed_by,
        l.split_note,
        l.tax_tag,
        yes(l.pending),
        yes(l.hidden),
        l.note,
        l.transaction_id,
      ]),
    ]);
  }

  getFullExport(viewerId: number): FullExport {
    // Settings are JSON this server wrote.
    const settings = Object.fromEntries(
      this.#exportReport.getExportedSettings().map(({ key, value }) => [key, JSON.parse(value) as unknown]),
    );
    return {
      format: EXPORT_FORMAT,
      version: EXPORT_FORMAT_VERSION,
      app_version: VERSION,
      exported_at: this.#dateService.getNow().toISOString(),
      settings,
      tables: this.#exportReport.getExportedTables(viewerId),
    };
  }
}
