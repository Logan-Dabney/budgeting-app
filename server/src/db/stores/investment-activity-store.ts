// The investment_transactions table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import { Statement } from '../statement.ts';
import type { IInvestmentActivityStore } from '../interfaces/investment-activity-store.ts';
import type { SyncedActivity, InvestmentCashKind } from '../types/investment-activity.ts';

// Plaid: amount is positive when cash leaves the account, so money in is negated.
const CASH_TOTALS: Record<InvestmentCashKind, string> = {
  dividends: `-SUM(amount) AS n FROM investment_transactions
    WHERE subtype IN ('dividend', 'qualified dividend', 'non-qualified dividend', 'interest')`,
  deposits: `-SUM(amount) AS n FROM investment_transactions
    WHERE type = 'cash' AND subtype IN ('deposit', 'contribution')`,
  withdrawals: `SUM(amount) AS n FROM investment_transactions
    WHERE type = 'cash' AND subtype IN ('withdrawal', 'distribution')`,
};

export class InvestmentActivityStore implements IInvestmentActivityStore {
  #anyForAccounts: Statement<[accountIds: string]>;
  #cashTotal: Record<InvestmentCashKind, Statement<{ from: string; to: string | null }, { n: number | null }>>;
  #upsert: Statement<SyncedActivity>;

  constructor(db: DatabaseSync) {
    this.#anyForAccounts = new Statement(
      db,
      'SELECT 1 FROM investment_transactions WHERE account_id IN (SELECT value FROM json_each(?)) LIMIT 1',
    );
    const total = (kind: InvestmentCashKind) =>
      new Statement<{ from: string; to: string | null }, { n: number | null }>(
        db,
        `SELECT ${CASH_TOTALS[kind]} AND date >= :from AND (:to IS NULL OR date <= :to)`,
      );
    this.#cashTotal = { dividends: total('dividends'), deposits: total('deposits'), withdrawals: total('withdrawals') };
    this.#upsert = new Statement(
      db,
      `
      INSERT INTO investment_transactions (investment_transaction_id, account_id, security_id, ticker, date, name,
        type, subtype, quantity, price, amount, fees, iso_currency_code, updated_at)
      VALUES (:investment_transaction_id, :account_id, :security_id, :ticker, :date, :name,
        :type, :subtype, :quantity, :price, :amount, :fees, :iso_currency_code, datetime('now'))
      ON CONFLICT(investment_transaction_id) DO UPDATE SET
        account_id = excluded.account_id, security_id = excluded.security_id, ticker = excluded.ticker,
        date = excluded.date, name = excluded.name, type = excluded.type, subtype = excluded.subtype,
        quantity = excluded.quantity, price = excluded.price, amount = excluded.amount, fees = excluded.fees,
        iso_currency_code = excluded.iso_currency_code, updated_at = excluded.updated_at`,
    );
  }

  hasActivityForAccounts(accountIds: string[]): boolean {
    return Boolean(this.#anyForAccounts.get(JSON.stringify(accountIds)));
  }

  getInvestmentCashTotal(kind: InvestmentCashKind, from: string, to?: string): number | null {
    const statement = this.#cashTotal[kind];
    if (!statement) throw new Error(`Unknown investment cash kind: ${kind}`);
    return statement.get({ from, to: to ?? null }).n;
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
