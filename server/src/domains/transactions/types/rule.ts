// The shapes RuleService takes and returns (../interfaces/rule-service.ts).

/** The rule preview's query string, or just the words. */
export type RuleQuery = string | { pattern?: string; apply_past?: string | boolean };

/** A merchant you keep moving to the same category by hand, offered as a rule. */
export type RuleSuggestion = { pattern: string; category_id: number; category: string; count: number };

/** What saving a rule from the app did. */
export type SavedRule = { id: number; recategorized: number; released: number };
