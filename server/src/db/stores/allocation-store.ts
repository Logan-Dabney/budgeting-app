// The allocations table. Statements run inside whatever transaction the caller has open.
import type { IAllocationStore } from '../interfaces/allocation-store.ts';
import type { AllocationRow, NewAllocation } from '../types/allocation.ts';
import { BaseStore } from './base-store.ts';

export class AllocationStore extends BaseStore implements IAllocationStore {
  #forMonth = this.db.prepare<[month: string], AllocationRow>('SELECT * FROM allocations WHERE month = ? ORDER BY id');
  #countForMonth = this.db.prepare<[month: string], { n: number }>(
    'SELECT COUNT(*) AS n FROM allocations WHERE month = ?',
  );
  #goalTotal = this.db.prepare<[goalId: number], { s: number }>(
    "SELECT COALESCE(SUM(amount), 0) AS s FROM allocations WHERE type = 'goal' AND target_id = ?",
  );
  #insert = this.db.prepare<NewAllocation>(`INSERT INTO allocations (month, type, target_id, label, amount)
        VALUES (:month, :type, :target_id, :label, :amount)`);
  #deleteForMonth = this.db.prepare<[month: string]>('DELETE FROM allocations WHERE month = ?');

  getAllocationsForMonthInAppliedOrder(month: string): AllocationRow[] {
    return this.#forMonth.all(month);
  }

  countAllocationsForMonth(month: string): number {
    return this.#countForMonth.getAggregate(month).n;
  }

  getGoalAllocationTotal(goalId: number): number {
    return this.#goalTotal.getAggregate(goalId).s;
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
