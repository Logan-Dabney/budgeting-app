// The rules table: the auto-rules that sort transactions, the rule editor and
// "remember this" (domains/transactions/rule-service.ts, domains/transactions/transaction-service.ts).
// The rules list with category names joins categories, so it is in the rules report.
import type { RuleRow, RuleFields } from '../types/rule.ts';

export interface IReadonlyRuleStore {
  /** Newest first (the newest matching rule wins); only rules that name a fund when onlyWithFund. */
  getRulesNewestFirst(options?: { onlyWithFund?: boolean }): RuleRow[];
  getRuleById(id: number): RuleRow | undefined;
  /**
   * The other rules (not exceptId) with the same words (any case), the same amount range and the
   * same kind (fund-only, with no category, or one that sets a category), newest first. Only the
   * ones this rule covers, which start on or after its start day (with none, every one); with
   * anyStart, every one.
   */
  getSameRulesNewestFirst(
    rule: Pick<RuleFields, 'pattern' | 'min_amount' | 'max_amount' | 'category_id' | 'starts_on'>,
    options?: { exceptId?: number; anyStart?: boolean },
  ): RuleRow[];
  /**
   * The newest rule for these words (any case) with no amount range: the fund-only one, or the one
   * with a category.
   */
  getPlainRuleForPattern(pattern: string, options: { fundOnly: boolean }): RuleRow | undefined;
}

export interface IRuleStore extends IReadonlyRuleStore {
  /** Returns the new rule's id. */
  insertRule(rule: RuleFields): number;
  /** Puts back a deleted rule with its own id and created_at (Undo). */
  restoreRule(rule: RuleRow): void;
  updateRule(id: number, rule: RuleFields): void;
  setRuleFund(id: number, fundId: number): void;
  deleteRule(id: number): void;
  /** Deletes the fund-only rules (no category) that draw from one of these funds. */
  deleteFundOnlyRulesForFunds(fundIds: number[]): void;
}
