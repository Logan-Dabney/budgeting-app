// Cards and loans, and the debt payoff planner. DebtService (../debt-service.ts) fills these.
import type { Debt, DebtPlan } from '../types/debt.ts';

export interface IReadonlyDebtService {
  /** Every card and loan, by name. `today` ('YYYY-MM-DD') dates a mortgage's months left; today when left out. */
  getDebts(today?: string): Debt[];
  /** `extra` and `strategy` override the saved settings when given. */
  getDebtPlan(today: string, options?: { extra?: number | string; strategy?: string }): DebtPlan;
}
