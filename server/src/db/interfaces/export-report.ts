// The export (domains/export/export-service.ts): your transactions as CSV lines, and every table
// you would take with you. Never a secret: no access tokens, passkeys, sessions, push
// subscriptions, push keys or receipt photo bytes.
import type { ExportRow, ExportTransactionLine } from '../types/export-report.ts';
import type { SettingRow } from '../types/setting.ts';

export interface IReadonlyExportReport {
  /**
   * Every transaction this person sees between two days (inclusive; null = no limit), hidden ones too, oldest
   * first. A split transaction is one line per part.
   */
  getTransactionLinesOldestFirst(from: string | null, to: string | null, viewerId: number): ExportTransactionLine[];
  /** The rows of each exported table that this person sees, by table name. */
  getExportedTables(viewerId: number): Record<string, ExportRow[]>;
  /** Only the settings you chose: the budget settings, the tax settings and the retirement plan. */
  getExportedSettings(): SettingRow[];
}
