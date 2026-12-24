// The rules report. Read-only: rules and hand-picked transactions with their category.
import type { IReadonlyRuleReport } from '../interfaces/rule-report.ts';
import type { RuleWithCategory } from '../types/rule.ts';
import type { HandPickedTarget } from '../types/rule-report.ts';
import { BaseReport } from './base-report.ts';

export class RuleReport extends BaseReport implements IReadonlyRuleReport {
  #withCategory = this.db.prepare<[], RuleWithCategory>(`
      SELECT r.*, c.name AS category FROM rules r LEFT JOIN categories c ON c.id = r.category_id
      WHERE r.category_id IS NULL OR c.id IS NOT NULL
      ORDER BY r.id DESC`);
  #handPicked = this.db.prepare<[], HandPickedTarget>(`
      SELECT t.date, t.amount, t.name, t.merchant_name, t.category_id, c.name AS category
      FROM shared_transactions t JOIN categories c ON c.id = t.category_id WHERE t.category_source = 'user'`);

  getRulesWithCategoryNewestFirst(): RuleWithCategory[] {
    return this.#withCategory.all();
  }

  getSharedHandPickedTransactionsWithCategoryName(): HandPickedTarget[] {
    return this.#handPicked.all();
  }
}
