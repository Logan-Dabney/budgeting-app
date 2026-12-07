// The mortgage_plans table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IMortgagePlanStore } from '../interfaces/mortgage-plan-store.ts';
import type { MortgagePlanRow, MortgagePlanFields } from '../types/mortgage-plan.ts';
import { row } from '../rows.ts';

export class MortgagePlanStore implements IMortgagePlanStore {
  #byAccount: StatementSync;
  #upsert: StatementSync;

  constructor(db: DatabaseSync) {
    this.#byAccount = db.prepare('SELECT * FROM mortgage_plans WHERE account_id = ?');
    this.#upsert = db.prepare(`
      INSERT INTO mortgage_plans (account_id, extra_monthly, extra_annual, annual_month, one_time, updated_at)
      VALUES (:account_id, :extra_monthly, :extra_annual, :annual_month, :one_time, datetime('now'))
      ON CONFLICT(account_id) DO UPDATE SET extra_monthly = excluded.extra_monthly, extra_annual = excluded.extra_annual,
        annual_month = excluded.annual_month, one_time = excluded.one_time, updated_at = excluded.updated_at`);
  }

  getMortgagePlan(accountId: string): MortgagePlanRow | undefined {
    return row<MortgagePlanRow>(this.#byAccount.get(accountId));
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
