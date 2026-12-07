// Rows of the funds table: sinking funds, and their groups (one level deep).

/** A funds row. A group has the fund it belongs to as parent_id. */
export type FundRow = {
  id: number;
  parent_id: number | null;
  name: string;
  emoji: string | null;
  target_amount: number | null;
  /** 'YYYY-MM-DD': the first (or only) due date. */
  due_date: string | null;
  /** 0 = once, 12 = every year, ... */
  repeat_months: number;
  monthly_amount: number | null;
  starting_balance: number;
  sort_order: number;
  created_at: string;
};

/** What a fund edit saves. */
export type FundFields = Pick<
  FundRow,
  | 'name'
  | 'emoji'
  | 'parent_id'
  | 'target_amount'
  | 'due_date'
  | 'repeat_months'
  | 'monthly_amount'
  | 'starting_balance'
>;
