// The allocations table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IAllocationStore } from '../interfaces/allocation-store.ts';
import type { AllocationRow, NewAllocation } from '../types/allocation.ts';
import { rows } from '../rows.ts';

export class AllocationStore implements IAllocationStore {
  #forMonth: StatementSync;
  #countForMonth: StatementSync;
  #goalTotal: StatementSync;
  #insert: StatementSync;
  #deleteForMonth: StatementSync;

  constructor(db: DatabaseSync) {
    this.#forMonth = db.prepare('SELECT * FROM allocations WHERE month = ? ORDER BY id');
    this.#countForMonth = db.prepare('SELECT COUNT(*) AS n FROM allocations WHERE month = ?');
    this.#goalTotal = db.prepare(
      "SELECT COALESCE(SUM(amount), 0) AS s FROM allocations WHERE type = 'goal' AND target_id = ?",
    );
    this.#insert = db.prepare(
      `INSERT INTO allocations (month, type, target_id, label, amount)
        VALUES (:month, :type, :target_id, :label, :amount)`,
    );
    this.#deleteForMonth = db.prepare('DELETE FROM allocations WHERE month = ?');
  }

  getAllocationsForMonthInAppliedOrder(month: string): AllocationRow[] {
    return rows<AllocationRow>(this.#forMonth.all(month));
  }

  countAllocationsForMonth(month: string): number {
    return this.#countForMonth.get(month).n as number;
  }

  getGoalAllocationTotal(goalId: number): number {
    return this.#goalTotal.get(goalId).s as number;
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
