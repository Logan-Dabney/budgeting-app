// Demo mode's made-up data. DemoService (../demo-service.ts) fills these.

export interface IReadonlyDemoService {
  /** True when the made-up connections are in the database. */
  hasDemoData(): boolean;
}

export interface IDemoService extends IReadonlyDemoService {
  /** Six months of made-up accounts and transactions, replacing any earlier ones; returns how many transactions. */
  seedDemoData(options?: { timezone?: string }): number;
  /** Removes the made-up connections and everything under them, the net worth history and the alerts. */
  clearDemoData(): void;
}
