// The one place the server asks what day or time it is, so every "today" is in the owner's time
// zone and a test can set the clock once. Helpers that work on a date they are given need neither
// the clock nor the time zone, and stay in utils/dates.ts.
import { DEFAULT_TIME_ZONE } from '../../config/constants.ts';
import { isMonth, localParts, monthOf, yearOf } from '../../utils/dates.ts';
import { badRequest } from '../../utils/http-errors.ts';
import type { LocalParts } from '../../utils/dates.ts';
import type { IReadonlyDateService } from './interfaces/date-service.ts';

export class DateService implements IReadonlyDateService {
  #getConfiguredTimeZone: () => string | undefined;
  #now: () => Date;

  constructor({
    getConfiguredTimeZone,
    now = () => new Date(),
  }: {
    /** Asked each time: it can change while the server runs. DEFAULT_TIME_ZONE when not set. */
    getConfiguredTimeZone: () => string | undefined;
    now?: () => Date;
  }) {
    this.#getConfiguredTimeZone = getConfiguredTimeZone;
    this.#now = now;
  }

  getNow(): Date {
    return this.#now();
  }

  getTimeZone(): string {
    return this.#getConfiguredTimeZone() || DEFAULT_TIME_ZONE;
  }

  getToday(): string {
    return this.getLocalParts().date;
  }

  getCurrentMonth(): string {
    return monthOf(this.getToday());
  }

  getLocalParts(at: Date = this.getNow()): LocalParts {
    return localParts(this.getTimeZone(), at);
  }

  parseMonthParam(value: unknown): string {
    // String(): a query value repeated (?month=a&month=b) arrives as a list, which then fails the check.
    const month = String(value || this.getCurrentMonth());
    if (!isMonth(month)) throw badRequest('month must look like YYYY-MM');
    return month;
  }

  parseYearParam(value: unknown): number {
    const year = Number(value || yearOf(this.getToday()));
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw badRequest('Pick a year');
    return year;
  }
}
