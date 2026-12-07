// Auto-rules (domains/transactions/categorize.ts): the rules list with category
// names, and the hand-picked transactions rules are suggested from. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import type { RuleWithCategory } from '../../types/rule.ts';
import { rows } from '../../rows.ts';

/** What a rule looks at in a transaction. */
export interface RuleTarget {
  date: string;
  amount: number;
  name: string;
  merchant_name: string | null;
}

export interface RulesReads {
  /** Every rule with its category's name, newest first. */
  getRulesWithCategoryNewestFirst(): RuleWithCategory[];
  /** Every transaction whose category you picked by hand, with the category's name. */
  pickedByHand(): (RuleTarget & { category_id: number; category: string })[];
}

export function rulesReads(db: DatabaseSync) {
  const withCategoryNewestFirst = db.prepare(
    `SELECT r.*, c.name AS category FROM rules r JOIN categories c ON c.id = r.category_id
    ORDER BY r.id DESC`,
  );
  const pickedByHand = db.prepare(
    `SELECT t.date, t.amount, t.name, t.merchant_name, t.category_id, c.name AS category
    FROM transactions t JOIN categories c ON c.id = t.category_id WHERE t.category_source = 'user'`,
  );

  return {
    getRulesWithCategoryNewestFirst: () => rows<RuleWithCategory>(withCategoryNewestFirst.all()),
    pickedByHand: () => rows<RuleTarget & { category_id: number; category: string }>(pickedByHand.all()),
  } satisfies RulesReads;
}
