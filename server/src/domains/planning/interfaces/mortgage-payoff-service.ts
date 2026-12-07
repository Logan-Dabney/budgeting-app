// The mortgage payoff planner: your saved extra payments and what they do to the payoff date
// and the interest. MortgagePayoffService (../mortgage-payoff-service.ts) fills these.
import type { MortgagePlan, PlanInput, MortgagePayoff } from '../types/mortgage-payoff.ts';

export interface IReadonlyMortgagePayoffService {
  /** The saved plan, or an empty one. */
  getMortgagePlan(accountId: string): MortgagePlan;
  /**
   * Pass `accountId` with `overrides` to try other numbers for that mortgage without saving
   * them.
   */
  getMortgagePayoff(today: string, options?: { accountId?: string; overrides?: PlanInput | null }): MortgagePayoff;
}

export interface IMortgagePayoffService extends IReadonlyMortgagePayoffService {
  /** Null when there is no such mortgage; 400 for a plan that doesn't check out. */
  saveMortgagePlan(accountId: string, input: PlanInput): MortgagePlan | null;
}
