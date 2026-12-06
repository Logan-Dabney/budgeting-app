// Rows of the goals table: savings goals, the emergency fund among them.

/** A goals row. */
export type GoalRow = {
  id: number;
  name: string;
  /** null for the emergency fund = work it out from spending. */
  target_amount: number | null;
  saved_amount: number;
  /** 'YYYY-MM-DD', optional. */
  target_date: string | null;
  is_emergency_fund: number;
  created_at: string;
};

/** What a goal edit saves. */
export type GoalFields = Pick<GoalRow, 'name' | 'target_amount' | 'target_date' | 'saved_amount'>;
