// The rules table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { IRuleStore } from '../interfaces/rule-store.ts';
import type { RuleRow, RuleFields } from '../types/rule.ts';
import { Statement } from '../statement.ts';

export class RuleStore implements IRuleStore {
  #newestFirst: Statement<[], RuleRow>;
  #withFundNewestFirst: Statement<[], RuleRow>;
  #byId: Statement<[id: number], RuleRow>;
  #sameId: Statement<Pick<RuleFields, 'pattern' | 'min_amount' | 'max_amount'> & { exceptId: number }, { id: number }>;
  #plainFor: Statement<[pattern: string], RuleRow>;
  #insert: Statement<RuleFields>;
  #update: Statement<RuleFields & { id: number }>;
  #setFund: Statement<{ id: number; fundId: number }>;
  #delete: Statement<[id: number]>;

  constructor(db: DatabaseSync) {
    this.#newestFirst = new Statement(db, 'SELECT * FROM rules ORDER BY id DESC');
    this.#withFundNewestFirst = new Statement(db, 'SELECT * FROM rules WHERE fund_id IS NOT NULL ORDER BY id DESC');
    this.#byId = new Statement(db, 'SELECT * FROM rules WHERE id = ?');
    this.#sameId = new Statement(
      db,
      `SELECT id FROM rules WHERE lower(pattern) = lower(:pattern) AND id != :exceptId
        AND min_amount IS :min_amount AND max_amount IS :max_amount`,
    );
    this.#plainFor = new Statement(
      db,
      'SELECT * FROM rules WHERE lower(pattern) = lower(?) AND min_amount IS NULL AND max_amount IS NULL',
    );
    this.#insert = new Statement(
      db,
      `INSERT INTO rules (pattern, category_id, min_amount, max_amount, starts_on, fund_id)
        VALUES (:pattern, :category_id, :min_amount, :max_amount, :starts_on, :fund_id)`,
    );
    this.#update = new Statement(
      db,
      `UPDATE rules SET pattern = :pattern, category_id = :category_id, min_amount = :min_amount,
        max_amount = :max_amount, starts_on = :starts_on, fund_id = :fund_id
        WHERE id = :id`,
    );
    this.#setFund = new Statement(db, 'UPDATE rules SET fund_id = :fundId WHERE id = :id');
    this.#delete = new Statement(db, 'DELETE FROM rules WHERE id = ?');
  }

  getRulesNewestFirst(options: { onlyWithFund?: boolean } = {}): RuleRow[] {
    const statement = options.onlyWithFund ? this.#withFundNewestFirst : this.#newestFirst;
    return statement.all();
  }

  getRuleById(id: number): RuleRow | undefined {
    return this.#byId.get(id);
  }

  getSameRuleId(rule: Pick<RuleFields, 'pattern' | 'min_amount' | 'max_amount'>, exceptId: number): number | undefined {
    const found = this.#sameId.get({
      pattern: rule.pattern,
      exceptId,
      min_amount: rule.min_amount,
      max_amount: rule.max_amount,
    });
    return found?.id;
  }

  getPlainRuleForPattern(pattern: string): RuleRow | undefined {
    return this.#plainFor.get(pattern);
  }

  insertRule(rule: RuleFields): number {
    return Number(this.#insert.run(ruleValues(rule)).lastInsertRowid);
  }

  updateRule(id: number, rule: RuleFields): void {
    this.#update.run({ id, ...ruleValues(rule) });
  }

  setRuleFund(id: number, fundId: number): void {
    this.#setFund.run({ id, fundId });
  }

  deleteRule(id: number): void {
    this.#delete.run(id);
  }
}

// Every column a rule's statements name, and nothing else (named values bind
// NULL for a missing key without a word, and throw on an extra one).
function ruleValues(rule: RuleFields) {
  return {
    pattern: rule.pattern,
    category_id: rule.category_id,
    min_amount: rule.min_amount,
    max_amount: rule.max_amount,
    starts_on: rule.starts_on,
    fund_id: rule.fund_id,
  };
}
