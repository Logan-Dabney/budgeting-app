// The year in review: a look back at a year, and the alert that opens it. YearReviewService
// (../year-review-service.ts) fills these.
import type { YearReview } from '../../../../../shared/types/year-review.ts';
import type { ReportAlert } from '../types/monthly-report.ts';

export interface IReadonlyYearReviewService {
  /** The year's finished months as of `today`. */
  getYearReview(year: number, today: string): YearReview;
  /**
   * The year whose review is due as of `parts` (the local date and hour), or null: once, in the first
   * days of January, with enough full months to look back on.
   */
  getDueReviewYear(parts: { date: string; hour: number }): number | null;
}

export interface IYearReviewService extends IReadonlyYearReviewService {
  /** Raises the year's alert; none when the year has no data or it was raised before. */
  createYearReviewAlert(year: number, today: string): ReportAlert[];
}
