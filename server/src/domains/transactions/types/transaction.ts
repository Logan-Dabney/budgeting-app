// The shapes TransactionService takes and returns (../interfaces/transaction-service.ts).
import type { ActivityRow } from '../../../db/types/activity-report.ts';
import type { TransactionWithCategory, SplitPart } from '../../../db/types/transaction-report.ts';
import type { TransactionFund, TransactionDetails } from '../../../db/types/transaction.ts';
import type { CostShare } from '../../../../../shared/types/shared-costs.ts';
import type { RuleRow } from '../../../db/types/rule.ts';

/** The Activity list's query string. */
export type ActivityQuery = {
  from?: string;
  to?: string;
  account_id?: string;
  /** Whose accounts: 'ours', or a person's id. */
  person?: string;
  limit?: number | string;
  category_id?: number | string;
  q?: string;
  /** 'true' (or '1'): hidden transactions too. */
  show_hidden?: string;
  /** 'true' (or '1'): only the ones to check (getMonthsToCheck). */
  to_check?: string;
};

/** A row of the list, with what getTransactions fills in. */
export type ActivityItem = ActivityRow & {
  fund?: string | null;
  /** 'you', 'auto', or null when there is no tag. */
  tax_tag_source?: string | null;
  tax_tag_set?: string | null;
  splits?: unknown[];
  /** The part someone else in the household pays; null when it isn't shared. */
  share?: CostShare | null;
  category_amount?: number;
};

/**
 * A transaction after its category changed, with the rule made. The rule's `previous` is the
 * merchant's rules it replaced, as they were: none when there were none, or when the new rule only
 * looks forward and goes on top of the merchant's rule, which stays.
 */
export type CategoryChange = Partial<TransactionWithCategory> & {
  splits: SplitPart[];
  rule: { id: number; pattern: string; recategorized: number; previous: RuleRow[] } | null;
};

/**
 * A transaction's fund after it changed, with the rule made or changed. `fund` is the fund's label:
 * null with no fund, undefined (left out of the JSON) when the label isn't found. The rule's `previous` is the
 * merchant's rule as it was, or null when there was none.
 */
export type FundChange = { transaction_id: string; fund: string | null | undefined } & Partial<TransactionFund> & {
    rule: { id: number; pattern: string; moved: number; previous: RuleRow | null } | null;
  };

/** A transaction's note, name and hidden after they changed. */
export type DetailsChange = { transaction_id: string } & TransactionDetails;
