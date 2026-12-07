// The funds table: sinking funds and their groups (domains/funds/fund-service.ts, month
// end, the rule editor).
import type { FundRow, FundFields } from '../types/fund.ts';

export interface IReadonlyFundStore {
  hasFund(id: number): boolean;
  getFundById(id: number): FundRow | undefined;
  /** The ids of the fund's groups. */
  getFundGroupIds(id: number): number[];
  /** Funds first, then groups, each by sort_order and name. */
  getFundsInDisplayOrder(): FundRow[];
}

export interface IFundStore extends IReadonlyFundStore {
  /** Returns the new fund's id. */
  insertFund(fund: FundFields): number;
  updateFund(id: number, fund: FundFields): void;
  /** Their groups and contributions go with them; fund_id elsewhere is cleared (foreign keys). */
  deleteFunds(ids: number[]): void;
}
