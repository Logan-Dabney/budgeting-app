// What each paycheck has to cover before the next one, and what is left to use. PaycheckPlanService
// (../paycheck-plan-service.ts) works it out each time: it stores nothing and moves no money.
import type { PaycheckPlan } from '../../../../../shared/types/paycheck-plan.ts';

export interface IReadonlyPaycheckPlanService {
  /** From `today` to the end of the next two paychecks. */
  getPaycheckPlan(today: string): PaycheckPlan;
}
