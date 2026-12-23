// What each paycheck has to cover before the next one, and what is left to use. PaycheckPlanService
// (../paycheck-plan-service.ts) works it out each time: it stores nothing and moves no money.
import type { PaycheckPlan } from '../../../../../shared/types/paycheck-plan.ts';
import type { Recurring } from '../types/recurring.ts';

export interface IReadonlyPaycheckPlanService {
  /** From `today` to the end of the next two paychecks. Pass `recurring` when it's already been worked out for today. */
  getPaycheckPlan(today: string, options?: { recurring?: Recurring }): PaycheckPlan;
  /** The paychecks that reached checking on or after `since`: each one's payer and day. */
  getPaychecksSince(since: string, recurring: Recurring): { name: string; date: string }[];
}
