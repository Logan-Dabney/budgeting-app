// The retirement plan you saved (domains/planning/retirement-service.ts). Built on the settings table's
// store, limited to its own keys.
import type { IRetirementPlanStore } from '../interfaces/retirement-plan-store.ts';
import { SETTING_KEYS } from '../../config/constants.ts';
import type { ISettingStore } from '../interfaces/setting-store.ts';

export class RetirementPlanStore implements IRetirementPlanStore {
  #settings: ISettingStore;

  constructor(settings: ISettingStore) {
    this.#settings = settings;
  }

  getRetirementPlan(): string | undefined {
    return this.#settings.getSettingValue(SETTING_KEYS.retirementPlan);
  }

  setRetirementPlan(json: string): void {
    this.#settings.upsertSetting(SETTING_KEYS.retirementPlan, json);
  }
}
