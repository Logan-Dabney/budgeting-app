// The allocations table. Statements run inside whatever transaction the caller has open.
import type { IAllocationStore } from '../interfaces/allocation-store.ts';
import type { AllocationRow, NewAllocation, Raise } from '../types/allocation.ts';
import { BaseStore } from './base-store.ts';

export class AllocationStore extends BaseStore implements IAllocationStore {
  #forMonth = this.db.prepare<[month: string], AllocationRow>('SELECT * FROM allocations WHERE month = ? ORDER BY id');
  #countForMonth = this.db.prepare<[month: string], { n: number }>(
    'SELECT COUNT(*) AS n FROM allocations WHERE month = ?',
  );
  #goalTotal = this.db.prepare<[goalId: number], { s: number }>(
    "SELECT COALESCE(SUM(amount), 0) AS s FROM allocations WHERE type = 'goal' AND target_id = ?",
  );
  #insert = this.db
    .prepare<NewAllocation>(`INSERT INTO allocations (month, type, target_id, label, amount, raised_to, raised_from)
        VALUES (:month, :type, :target_id, :label, :amount, :raised_to, :raised_from)`);
  #deleteForMonth = this.db.prepare<[month: string]>('DELETE FROM allocations WHERE month = ?');

  #raise = this.db.prepare<[id: number], Raise>(
    'SELECT id, target_id, amount, raised_to, raised_from FROM allocations WHERE id = ? AND raised_to IS NOT NULL',
  );
  #raisesAfter = this.db.prepare<{ id: number; categoryId: number }, Raise>(
    `SELECT id, target_id, amount, raised_to, raised_from FROM allocations
      WHERE type = 'raise_budget' AND target_id = :categoryId AND id > :id AND raised_to IS NOT NULL ORDER BY id`,
  );
  #updateRaisedTo = this.db.prepare<{ id: number; raisedTo: number }>(
    'UPDATE allocations SET raised_to = :raisedTo WHERE id = :id',
  );

  getAllocationsForMonthInAppliedOrder(month: string): AllocationRow[] {
    return this.#forMonth.all(month);
  }

  countAllocationsForMonth(month: string): number {
    return this.#countForMonth.getOrThrow(month).n;
  }

  getGoalAllocationTotal(goalId: number): number {
    return this.#goalTotal.getOrThrow(goalId).s;
  }

  insertAllocation(allocation: NewAllocation): number {
    const result = this.#insert.run({
      month: allocation.month,
      type: allocation.type,
      target_id: allocation.target_id,
      label: allocation.label,
      amount: allocation.amount,
      raised_to: allocation.raised_to ?? null,
      raised_from: allocation.raised_from ?? null,
    });
    return Number(result.lastInsertRowid);
  }

  getRaise(id: number): Raise | undefined {
    return this.#raise.get(id);
  }

  getRaisesAfter(id: number, categoryId: number): Raise[] {
    return this.#raisesAfter.all({ id, categoryId });
  }

  updateRaisedTo(id: number, raisedTo: number): void {
    this.#updateRaisedTo.run({ id, raisedTo });
  }

  deleteAllocationsForMonth(month: string): void {
    this.#deleteForMonth.run(month);
  }
}
