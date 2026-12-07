// The allocations table. Statements run inside whatever transaction the caller has open.
import type { IAllocationStore } from '../interfaces/allocation-store.ts';
import type { AllocationRow, NewAllocation } from '../types/allocation.ts';
import type { Database } from '../database.ts';
import type { Statement } from '../statement.ts';

export class AllocationStore implements IAllocationStore {
  #forMonth: Statement<[month: string], AllocationRow>;
  #countForMonth: Statement<[month: string], { n: number }>;
  #goalTotal: Statement<[goalId: number], { s: number }>;
  #insert: Statement<NewAllocation>;
  #deleteForMonth: Statement<[month: string]>;

  constructor(db: Database) {
    this.#forMonth = db.prepare('SELECT * FROM allocations WHERE month = ? ORDER BY id');
    this.#countForMonth = db.prepare('SELECT COUNT(*) AS n FROM allocations WHERE month = ?');
    this.#goalTotal = db.prepare(
      "SELECT COALESCE(SUM(amount), 0) AS s FROM allocations WHERE type = 'goal' AND target_id = ?",
    );
    this.#insert = db.prepare(`INSERT INTO allocations (month, type, target_id, label, amount)
        VALUES (:month, :type, :target_id, :label, :amount)`);
    this.#deleteForMonth = db.prepare('DELETE FROM allocations WHERE month = ?');
  }

  getAllocationsForMonthInAppliedOrder(month: string): AllocationRow[] {
    return this.#forMonth.all(month);
  }

  countAllocationsForMonth(month: string): number {
    return this.#countForMonth.get(month).n;
  }

  getGoalAllocationTotal(goalId: number): number {
    return this.#goalTotal.get(goalId).s;
  }

  insertAllocation(allocation: NewAllocation): number {
    const result = this.#insert.run({
      month: allocation.month,
      type: allocation.type,
      target_id: allocation.target_id,
      label: allocation.label,
      amount: allocation.amount,
    });
    return Number(result.lastInsertRowid);
  }

  deleteAllocationsForMonth(month: string): void {
    this.#deleteForMonth.run(month);
  }
}
