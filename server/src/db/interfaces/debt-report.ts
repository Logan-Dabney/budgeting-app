// The debt planner (domains/planning/debt-service.ts listDebts): cards and loans with a balance, with
// their connection and mortgage details.
import type { DebtRow } from '../types/debt-report.ts';

export interface IReadonlyDebtReport {
  /** Every card and loan with a balance above zero, by name. */
  getDebtsByName(): DebtRow[];
}
