// The retirement plan you saved (domains/planning/retirement-service.ts). Values are JSON text; the owner
// parses them.

export interface IReadonlyRetirementPlanStore {
  getRetirementPlan(): string | undefined;
}

export interface IRetirementPlanStore extends IReadonlyRetirementPlanStore {
  setRetirementPlan(json: string): void;
}
