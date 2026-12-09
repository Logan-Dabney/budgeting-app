// What the export (../export-service.ts) takes and returns.
import type { ExportRow } from '../../../db/types/export-report.ts';

/** Days to include, inclusive; null = no limit on that side. */
export type DateRange = { from: string | null; to: string | null };

/** The full export: everything you would take with you, as one JSON file. */
export type FullExport = {
  /** Always 'budgeting-app-export', so an import knows the file. */
  format: string;
  /** EXPORT_FORMAT_VERSION when it was made. */
  version: number;
  /** The app's version that made it. */
  app_version: string;
  /** When it was made (ISO time). */
  exported_at: string;
  /** Your settings by key, values as saved. */
  settings: Record<string, unknown>;
  /** Each table's rows by table name, columns as the database names them. */
  tables: Record<string, ExportRow[]>;
};
