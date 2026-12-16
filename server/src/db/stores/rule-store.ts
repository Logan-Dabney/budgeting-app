// The rules table. Statements run inside whatever transaction the caller has open.
import type { IRuleStore } from '../interfaces/rule-store.ts';
import type { RuleRow, RuleFields } from '../types/rule.ts';
import { BaseStore } from './base-store.ts';

export class RuleStore extends BaseStore implements IRuleStore {
  #newestFirst = this.db.prepare<[], RuleRow>('SELECT * FROM rules ORDER BY id DESC');
  #withFundNewestFirst = this.db.prepare<[], RuleRow>('SELECT * FROM rules WHERE fund_id IS NOT NULL ORDER BY id DESC');
  #byId = this.db.prepare<[id: number], RuleRow>('SELECT * FROM rules WHERE id = ?');
  #sameId = this.db.prepare<
    Pick<RuleFields, 'pattern' | 'min_amount' | 'max_amount'> & { exceptId: number },
    { id: number }
  >(`SELECT id FROM rules WHERE lower(pattern) = lower(:pattern) AND id != :exceptId
        AND min_amount IS :min_amount AND max_amount IS :max_amount`);
  #plainFor = this.db.prepare<[pattern: string], RuleRow>(
    'SELECT * FROM rules WHERE lower(pattern) = lower(?) AND min_amount IS NULL AND max_amount IS NULL',
  );
  #insert = this.db
    .prepare<RuleFields>(`INSERT INTO rules (pattern, category_id, min_amount, max_amount, starts_on, fund_id)
        VALUES (:pattern, :category_id, :min_amount, :max_amount, :starts_on, :fund_id)`);
  #restore = this.db.prepare<RuleRow>(`INSERT INTO rules
        (id, pattern, category_id, created_at, min_amount, max_amount, starts_on, fund_id)
        VALUES (:id, :pattern, :category_id, :created_at, :min_amount, :max_amount, :starts_on, :fund_id)`);
  #update = this.db.prepare<
    RuleFields & { id: number }
  >(`UPDATE rules SET pattern = :pattern, category_id = :category_id, min_amount = :min_amount,
        max_amount = :max_amount, starts_on = :starts_on, fund_id = :fund_id
        WHERE id = :id`);
  #setFund = this.db.prepare<{ id: number; fundId: number }>('UPDATE rules SET fund_id = :fundId WHERE id = :id');
  #delete = this.db.prepare<[id: number]>('DELETE FROM rules WHERE id = ?');
  #deleteFundOnly = this.db.prepare<[fundId: number]>('DELETE FROM rules WHERE category_id IS NULL AND fund_id = ?');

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

  restoreRule(rule: RuleRow): void {
    this.#restore.run({ ...ruleValues(rule), id: rule.id, created_at: rule.created_at });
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

  deleteFundOnlyRulesForFunds(fundIds: number[]): void {
    for (const id of fundIds) this.#deleteFundOnly.run(id);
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
