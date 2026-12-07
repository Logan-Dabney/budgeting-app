// The mortgage_plans table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { IMortgagePlanStore } from '../interfaces/mortgage-plan-store.ts';
import type { MortgagePlanRow, MortgagePlanFields } from '../types/mortgage-plan.ts';
import { Statement } from '../statement.ts';

export class MortgagePlanStore implements IMortgagePlanStore {
  #byAccount: Statement<[accountId: string], MortgagePlanRow>;
  #upsert: Statement<MortgagePlanFields & { account_id: string }>;

  constructor(db: DatabaseSync) {
    this.#byAccount = new Statement(db, 'SELECT * FROM mortgage_plans WHERE account_id = ?');
    this.#upsert = new Statement(
      db,
      `
      INSERT INTO mortgage_plans (account_id, extra_monthly, extra_annual, annual_month, one_time, updated_at)
      VALUES (:account_id, :extra_monthly, :extra_annual, :annual_month, :one_time, datetime('now'))
      ON CONFLICT(account_id) DO UPDATE SET extra_monthly = excluded.extra_monthly, extra_annual = excluded.extra_annual,
        annual_month = excluded.annual_month, one_time = excluded.one_time, updated_at = excluded.updated_at`,
    );
  }

  getMortgagePlan(accountId: string): MortgagePlanRow | undefined {
    return this.#byAccount.get(accountId);
  }

  upsertMortgagePlan(accountId: string, plan: MortgagePlanFields): void {
    this.#upsert.run({
      account_id: accountId,
      extra_monthly: plan.extra_monthly,
      extra_annual: plan.extra_annual,
      annual_month: plan.annual_month,
      one_time: plan.one_time,
    });
  }
}
