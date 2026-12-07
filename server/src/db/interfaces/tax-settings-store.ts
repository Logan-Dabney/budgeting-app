// Filing status and the numbers entered from tax forms, per year (domains/taxes/tax-service.ts). Values
// are JSON text; the owner parses them.
import type { TaxSettingKey } from '../types/setting.ts';

export interface IReadonlyTaxSettingsStore {
  getTaxSetting(key: TaxSettingKey): string | undefined;
}

export interface ITaxSettingsStore extends IReadonlyTaxSettingsStore {
  setTaxSetting(key: TaxSettingKey, json: string): void;
}
