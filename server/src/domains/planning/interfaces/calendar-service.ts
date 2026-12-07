// The bill calendar and the day-by-day checking balance projection behind it (and behind the
// low balance alert). CalendarService (../calendar-service.ts) fills these.
import type { Recurring } from '../types/recurring.ts';
import type { BalanceProjection, BillCalendar } from '../types/calendar.ts';

export interface IReadonlyCalendarService {
  /**
   * The checking balance day by day from `today` to `to`. Pass `recurring` when it's already
   * been worked out for today.
   */
  getBalanceProjection(today: string, to: string, options?: { recurring?: Recurring }): BalanceProjection;
  /** One month ('YYYY-MM') of the bill calendar. */
  getBillCalendar(today: string, month: string, options?: { recurring?: Recurring }): BillCalendar;
}
