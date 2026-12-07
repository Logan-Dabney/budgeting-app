// The auto-rules and sorting every transaction by them. RuleService (../rule-service.ts)
// fills these.
import type { RuleFields, RuleWithCategory } from '../../../db/types/rule.ts';

/** The rule preview's query string, or just the words. */
export type RuleQuery = string | { pattern?: string; apply_past?: string | boolean };

/** A merchant you keep moving to the same category by hand, offered as a rule. */
export type RuleSuggestion = { pattern: string; category_id: number; category: string; count: number };

/** What saving a rule from the app did. */
export type SavedRule = { id: number; recategorized: number; released: number };

export interface IReadonlyRuleService {
  /** Every rule, newest first, with how many transactions it sorts now. */
  getRulesWithCounts(): (RuleWithCategory & { matches: number })[];
  /** What a rule would catch before it is saved; `today` starts a rule that only looks forward. */
  previewRule(
    query?: RuleQuery,
    today?: string,
  ): { matches: number; by_hand: number; past?: number; examples: string[] };
  /** Merchants moved to the same category by hand at least twice without a rule, most first. */
  getRuleSuggestions(): RuleSuggestion[];
}

export interface IRuleService extends IReadonlyRuleService {
  /** Sorts every transaction you didn't sort by hand, then lets rules pick funds; returns how many changed category. */
  categorizeAllTransactions(): number;
  /** Lets the rules pick the fund of every transaction you didn't set by hand; returns how many changed. */
  assignFundsByRules(): number;
  /**
   * Adds a rule (or replaces the one with the same words and amount range) as the newest;
   * returns its id. Takes clean fields, or the words and a category.
   */
  saveRule(pattern: string | RuleFields, categoryId?: number, options?: object): number;
  /** From the app: checks and saves a new rule, then re-sorts. 400 for a bad rule. */
  addRule(body: unknown, today: string): SavedRule;
  /** From the app: checks and changes a rule in place, then re-sorts. 404 or 400. */
  changeRule(id: unknown, body: unknown, today: string): SavedRule;
  /** Deletes a rule and re-sorts. */
  deleteRule(id: unknown): { recategorized: number };
}
