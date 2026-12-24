// The investment_transactions table. Statements run inside whatever transaction the caller has open.
import { BaseStore } from './base-store.ts';
import type { IInvestmentActivityStore } from '../interfaces/investment-activity-store.ts';
import type { SyncedActivity, InvestmentCashKind } from '../types/investment-activity.ts';

// Plaid: amount is positive when cash leaves the account, so money in is negated.
const CASH_TOTALS: Record<InvestmentCashKind, string> = {
  dividends: `-SUM(amount) AS n FROM shared_investment_transactions
    WHERE subtype IN ('dividend', 'qualified dividend', 'non-qualified dividend', 'interest')`,
  deposits: `-SUM(amount) AS n FROM shared_investment_transactions
    WHERE type = 'cash' AND subtype IN ('deposit', 'contribution')`,
  withdrawals: `SUM(amount) AS n FROM shared_investment_transactions
    WHERE type = 'cash' AND subtype IN ('withdrawal', 'distribution')`,
};

export class InvestmentActivityStore extends BaseStore implements IInvestmentActivityStore {
  #anyForAccounts = this.db.prepare<[accountIds: string]>(
    'SELECT 1 FROM investment_transactions WHERE account_id IN (SELECT value FROM json_each(?)) LIMIT 1',
  );
  #cashTotal = {
    dividends: this.#prepareCashTotal('dividends'),
    deposits: this.#prepareCashTotal('deposits'),
    withdrawals: this.#prepareCashTotal('withdrawals'),
  };
  #setStaysShared = this.db.prepare<{ accountId: string; before: string | null }>(
    'UPDATE investment_transactions SET stays_shared = COALESCE(date < :before, 0) WHERE account_id = :accountId',
  );
  #anyShared = this.db.prepare<[accountId: string]>(
    'SELECT 1 FROM shared_investment_transactions WHERE account_id = ? LIMIT 1',
  );
  #moveShared = this.db.prepare<{ fromId: string; toId: string }>(`
      UPDATE investment_transactions SET account_id = :toId, stays_shared = 0
      WHERE account_id = :fromId AND stays_shared = 1`);
  #upsert = this.db.prepare<SyncedActivity>(`
      INSERT INTO investment_transactions (investment_transaction_id, account_id, security_id, ticker, date, name,
        type, subtype, quantity, price, amount, fees, iso_currency_code, updated_at)
      VALUES (:investment_transaction_id, :account_id, :security_id, :ticker, :date, :name,
        :type, :subtype, :quantity, :price, :amount, :fees, :iso_currency_code, datetime('now'))
      ON CONFLICT(investment_transaction_id) DO UPDATE SET
        account_id = excluded.account_id, security_id = excluded.security_id, ticker = excluded.ticker,
        date = excluded.date, name = excluded.name, type = excluded.type, subtype = excluded.subtype,
        quantity = excluded.quantity, price = excluded.price, amount = excluded.amount, fees = excluded.fees,
        iso_currency_code = excluded.iso_currency_code, updated_at = excluded.updated_at`);

  #prepareCashTotal(kind: InvestmentCashKind) {
    return this.db.prepare<{ from: string; to: string | null }, { n: number | null }>(
      `SELECT ${CASH_TOTALS[kind]} AND date >= :from AND (:to IS NULL OR date <= :to)`,
    );
  }

  hasActivityForAccounts(accountIds: string[]): boolean {
    return Boolean(this.#anyForAccounts.get(JSON.stringify(accountIds)));
  }

  getSharedInvestmentCashTotal(kind: InvestmentCashKind, from: string, to?: string): number | null {
    const statement = this.#cashTotal[kind];
    if (!statement) throw new Error(`Unknown investment cash kind: ${kind}`);
    return statement.getOrThrow({ from, to: to ?? null }).n;
  }

  hasSharedActivityOf(accountId: string): boolean {
    return Boolean(this.#anyShared.get(accountId));
  }

  setStaysShared(accountId: string, before: string | null): void {
    this.#setStaysShared.run({ accountId, before });
  }

  moveSharedActivity(fromId: string, toId: string): void {
    this.#moveShared.run({ fromId, toId });
  }

  upsertInvestmentActivity(activity: SyncedActivity): void {
    this.#upsert.run({
      investment_transaction_id: activity.investment_transaction_id,
      account_id: activity.account_id,
      security_id: activity.security_id,
      ticker: activity.ticker,
      date: activity.date,
      name: activity.name,
      type: activity.type,
      subtype: activity.subtype,
      quantity: activity.quantity,
      price: activity.price,
      amount: activity.amount,
      fees: activity.fees,
      iso_currency_code: activity.iso_currency_code,
    });
  }
}
