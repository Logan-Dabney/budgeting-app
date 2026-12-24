// Auto-rules (domains/transactions/rule-service.ts): the rules list with category
// names, and the hand-picked transactions rules are suggested from.
import type { RuleWithCategory } from '../types/rule.ts';
import type { HandPickedTarget } from '../types/rule-report.ts';

export interface IReadonlyRuleReport {
  /** Every rule with its category's name (null for a fund-only rule), newest first. */
  getRulesWithCategoryNewestFirst(): RuleWithCategory[];
  /**
   * Every transaction whose category you picked by hand, with the category's name. Ones that came
   * with a category from another app's export are left out.
   */
  getHandPickedTransactionsWithCategoryName(): HandPickedTarget[];
}
