// The rentcast_usage table: paid RentCast requests made each month, against
// the monthly cap (domains/home/home-value-service.ts). Kept in the database so a
// restart doesn't reset it.

export interface IReadonlyRentcastUsageStore {
  /** Requests made in this month ('YYYY-MM'), 0 if none. */
  getRentcastRequestsUsed(month: string): number;
}

export interface IRentcastUsageStore extends IReadonlyRentcastUsageStore {
  /**
   * Takes one request from the month's allowance and returns true, or returns
   * false when `limit` are used already. Checks and counts in one call, before
   * the request is sent, so nothing can slip past the cap.
   */
  takeRentcastRequest(month: string, limit: number): boolean;
}
