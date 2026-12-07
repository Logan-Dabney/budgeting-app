// The rules report. Read-only: rules and hand-picked transactions with their category.
import type { DatabaseSync } from 'node:sqlite';
import type { IReadonlyRuleReport } from '../interfaces/rule-report.ts';
import type { RuleWithCategory } from '../types/rule.ts';
import type { HandPickedTarget } from '../types/rule-report.ts';
import { Statement } from '../statement.ts';

export class RuleReport implements IReadonlyRuleReport {
  #withCategory: Statement<[], RuleWithCategory>;
  #handPicked: Statement<[], HandPickedTarget>;

  constructor(db: DatabaseSync) {
    this.#withCategory = new Statement(
      db,
      `
      SELECT r.*, c.name AS category FROM rules r JOIN categories c ON c.id = r.category_id
      ORDER BY r.id DESC`,
    );
    this.#handPicked = new Statement(
      db,
      `
      SELECT t.date, t.amount, t.name, t.merchant_name, t.category_id, c.name AS category
      FROM transactions t JOIN categories c ON c.id = t.category_id WHERE t.category_source = 'user'`,
    );
  }

  getRulesWithCategoryNewestFirst(): RuleWithCategory[] {
    return this.#withCategory.all();
  }

  getHandPickedTransactionsWithCategoryName(): HandPickedTarget[] {
    return this.#handPicked.all();
  }
}
