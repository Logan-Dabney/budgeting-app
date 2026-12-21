// The shapes RuleService takes and returns (../interfaces/rule-service.ts).
import type { RuleRow } from '../../../db/types/rule.ts';

/** The rule preview's query string, or just the words. */
export type RuleQuery = string | { pattern?: string; apply_past?: string | boolean };

/** A merchant you keep moving to the same category by hand, offered as a rule. */
export type RuleSuggestion = { pattern: string; category_id: number; category: string; count: number };

/** A rule saveRule added, and the rules it replaced (as they were, for Undo; none when it replaced none). */
export type RuleReplacement = { id: number; replaced: RuleRow[] };

/** What saving a rule from the app did. */
export type SavedRule = { id: number; recategorized: number; released: number };
