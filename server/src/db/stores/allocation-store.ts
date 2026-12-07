// The allocations table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { IAllocationStore } from '../interfaces/allocation-store.ts';
import type { AllocationRow, NewAllocation } from '../types/allocation.ts';
import { Statement } from '../statement.ts';

export class AllocationStore implements IAllocationStore {
  #forMonth: Statement<[month: string], AllocationRow>;
  #countForMonth: Statement<[month: string], { n: number }>;
  #goalTotal: Statement<[goalId: number], { s: number }>;
  #insert: Statement<NewAllocation>;
  #deleteForMonth: Statement<[month: string]>;

  constructor(db: DatabaseSync) {
    this.#forMonth = new Statement(db, 'SELECT * FROM allocations WHERE month = ? ORDER BY id');
    this.#countForMonth = new Statement(db, 'SELECT COUNT(*) AS n FROM allocations WHERE month = ?');
    this.#goalTotal = new Statement(
      db,
      "SELECT COALESCE(SUM(amount), 0) AS s FROM allocations WHERE type = 'goal' AND target_id = ?",
    );
    this.#insert = new Statement(
      db,
      `INSERT INTO allocations (month, type, target_id, label, amount)
        VALUES (:month, :type, :target_id, :label, :amount)`,
    );
    this.#deleteForMonth = new Statement(db, 'DELETE FROM allocations WHERE month = ?');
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
