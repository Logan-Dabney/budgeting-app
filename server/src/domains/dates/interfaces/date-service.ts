// What day and time it is, in the owner's time zone. DateService (../date-service.ts) fills this.
import type { LocalParts } from '../../../utils/dates.ts';

export interface IReadonlyDateService {
  getNow(): Date;
  /** The time zone in effect: TIMEZONE, or what was saved over it in Settings. */
  getTimeZone(): string;
  /** Today, 'YYYY-MM-DD'. */
  getToday(): string;
  /** This month, 'YYYY-MM'. */
  getCurrentMonth(): string;
  /** The date, hour, minute and weekday it is, or was at `at`. */
  getLocalParts(at?: Date): LocalParts;
  /** A month a request named, or this month when it named none. 400 for anything that isn't a real month as YYYY-MM. */
  parseMonthParam(value: unknown): string;
  /** A year a request named, or this year when it named none. 400 for anything that isn't one. */
  parseYearParam(value: unknown): number;
}
