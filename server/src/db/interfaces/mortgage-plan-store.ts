// The mortgage_plans table: the extra payments you plan to make
// (domains/planning/mortgage-payoff-service.ts). Month end reads it through the mortgage report.
import type { MortgagePlanRow, MortgagePlanFields } from '../types/mortgage-plan.ts';

export interface IReadonlyMortgagePlanStore {
  getMortgagePlan(accountId: string): MortgagePlanRow | undefined;
}

export interface IMortgagePlanStore extends IReadonlyMortgagePlanStore {
  upsertMortgagePlan(accountId: string, plan: MortgagePlanFields): void;
}
