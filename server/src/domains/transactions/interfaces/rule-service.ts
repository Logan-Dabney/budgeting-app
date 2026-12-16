// The auto-rules and sorting every transaction by them. RuleService (../rule-service.ts)
// fills these.
import type { RuleFields, RuleRow, RuleWithCategory } from '../../../db/types/rule.ts';
import type { RuleQuery, RuleSuggestion, SavedRule } from '../types/rule.ts';

export interface IReadonlyRuleService {
  /** Every rule, newest first, with how many transactions it sorts now. */
  getRulesWithCounts(): (RuleWithCategory & { matches: number })[];
  /**
   * What a rule would catch before it is saved; `today` starts a rule that only looks forward.
   * more_examples: it catches more merchant names than `examples` lists.
   */
  previewRule(
    query?: RuleQuery,
    today?: string,
  ): { matches: number; by_hand: number; past?: number; examples: string[]; more_examples: boolean };
  /** Merchants moved to the same category by hand at least twice without a rule, most first. */
  getRuleSuggestions(): RuleSuggestion[];
}

export interface IRuleService extends IReadonlyRuleService {
  /** Sorts every transaction you didn't sort by hand, then lets rules pick funds; returns how many changed category or fund. */
  categorizeAllTransactions(): number;
  /** Lets the rules pick the fund of every transaction you didn't set by hand; returns how many changed fund. */
  assignFundsByRules(): number;
  /**
   * Adds a rule (or replaces the one with the same words and amount range) as the newest;
   * returns its id. Takes clean fields, or the words and a category.
   */
  saveRule(pattern: string | RuleFields, categoryId?: number, options?: object): number;
  /** From the app: checks and saves a new rule, then re-sorts. 400 for a bad rule. */
  addRule(body: Record<string, unknown> | undefined, today: string): SavedRule;
  /** From the app: checks and changes a rule in place, then re-sorts. 404 or 400. */
  changeRule(id: unknown, body: Record<string, unknown> | undefined, today: string): SavedRule;
  /** The category rule that sorted this transaction, or null when no rule did. */
  getCategoryRuleForTransaction(transactionId: string): RuleRow | null;
  /** Undo of a Save: deletes the rule, puts back the rule it replaced (with its id) if any, and re-sorts. */
  undoRuleChange(id: unknown, previous: unknown): { recategorized: number };
  /** Deletes a rule and re-sorts. */
  deleteRule(id: unknown): { recategorized: number };
}
