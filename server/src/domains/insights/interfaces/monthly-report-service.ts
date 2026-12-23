// The monthly report: a look back at a finished month, and the alert that opens it.
// MonthlyReportService (../monthly-report-service.ts) fills these.
import type { MonthlyReport, ReportAlert } from '../types/monthly-report.ts';

export interface IReadonlyMonthlyReportService {
  /** The month ('YYYY-MM'). */
  getMonthlyReport(month: string, today: string): MonthlyReport;
  /**
   * The month whose report is due as of `parts` (the local date and hour), or null: on the first
   * days of a month after the report hour, once.
   */
  getDueReportMonth(parts: { date: string; hour: number }): string | null;
}

export interface IMonthlyReportService extends IReadonlyMonthlyReportService {
  /** Raises the month's report alert; none when the month has no data or it was raised before. */
  createMonthlyReportAlert(month: string, today: string): ReportAlert[];
}
