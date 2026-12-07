// The rules report. Read-only: rules and hand-picked transactions with their category.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IReadonlyRuleReport } from '../interfaces/rule-report.ts';
import type { RuleWithCategory } from '../types/rule.ts';
import type { HandPickedTarget } from '../types/rule-report.ts';
import { rows } from '../rows.ts';

export class RuleReport implements IReadonlyRuleReport {
  #withCategory: StatementSync;
  #handPicked: StatementSync;

  constructor(db: DatabaseSync) {
    this.#withCategory = db.prepare(`
      SELECT r.*, c.name AS category FROM rules r JOIN categories c ON c.id = r.category_id
      ORDER BY r.id DESC`);
    this.#handPicked = db.prepare(`
      SELECT t.date, t.amount, t.name, t.merchant_name, t.category_id, c.name AS category
      FROM transactions t JOIN categories c ON c.id = t.category_id WHERE t.category_source = 'user'`);
  }

  getRulesWithCategoryNewestFirst(): RuleWithCategory[] {
    return rows<RuleWithCategory>(this.#withCategory.all());
  }

  getHandPickedTransactionsWithCategoryName(): HandPickedTarget[] {
    return rows<HandPickedTarget>(this.#handPicked.all());
  }
}
