// The rules table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IRuleStore } from '../interfaces/rule-store.ts';
import type { RuleRow, RuleFields } from '../types/rule.ts';
import { row, rows } from '../rows.ts';

export class RuleStore implements IRuleStore {
  #newestFirst: StatementSync;
  #withFundNewestFirst: StatementSync;
  #byId: StatementSync;
  #sameId: StatementSync;
  #plainFor: StatementSync;
  #insert: StatementSync;
  #update: StatementSync;
  #setFund: StatementSync;
  #delete: StatementSync;

  constructor(db: DatabaseSync) {
    this.#newestFirst = db.prepare('SELECT * FROM rules ORDER BY id DESC');
    this.#withFundNewestFirst = db.prepare('SELECT * FROM rules WHERE fund_id IS NOT NULL ORDER BY id DESC');
    this.#byId = db.prepare('SELECT * FROM rules WHERE id = ?');
    this.#sameId = db.prepare(
      `SELECT id FROM rules WHERE lower(pattern) = lower(:pattern) AND id != :exceptId
        AND min_amount IS :min_amount AND max_amount IS :max_amount`,
    );
    this.#plainFor = db.prepare(
      'SELECT * FROM rules WHERE lower(pattern) = lower(?) AND min_amount IS NULL AND max_amount IS NULL',
    );
    this.#insert = db.prepare(
      `INSERT INTO rules (pattern, category_id, min_amount, max_amount, starts_on, fund_id)
        VALUES (:pattern, :category_id, :min_amount, :max_amount, :starts_on, :fund_id)`,
    );
    this.#update = db.prepare(
      `UPDATE rules SET pattern = :pattern, category_id = :category_id, min_amount = :min_amount,
        max_amount = :max_amount, starts_on = :starts_on, fund_id = :fund_id
        WHERE id = :id`,
    );
    this.#setFund = db.prepare('UPDATE rules SET fund_id = :fundId WHERE id = :id');
    this.#delete = db.prepare('DELETE FROM rules WHERE id = ?');
  }

  getRulesNewestFirst(options: { onlyWithFund?: boolean } = {}): RuleRow[] {
    const statement = options.onlyWithFund ? this.#withFundNewestFirst : this.#newestFirst;
    return rows<RuleRow>(statement.all());
  }

  getRuleById(id: number): RuleRow | undefined {
    return row<RuleRow>(this.#byId.get(id));
  }

  getSameRuleId(rule: Pick<RuleFields, 'pattern' | 'min_amount' | 'max_amount'>, exceptId: number): number | undefined {
    const found = row<{ id: number }>(
      this.#sameId.get({
        pattern: rule.pattern,
        exceptId,
        min_amount: rule.min_amount,
        max_amount: rule.max_amount,
      }),
    );
    return found?.id;
  }

  getPlainRuleForPattern(pattern: string): RuleRow | undefined {
    return row<RuleRow>(this.#plainFor.get(pattern));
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
