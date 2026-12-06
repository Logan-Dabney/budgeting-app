// Sinking funds, the money put into them, and what you decided to do with a
// month's leftover (allocations, which can also put money into a fund). Each
// kind of caller gets its own part: fund lookups, fund edits, contributions
// by hand, month end, the goal totals the Goals tab shows, and demo data.
// Statements run inside whatever transaction() the caller has open, as before.
import type { DatabaseSync } from 'node:sqlite';
import { row, rows } from '../rows.ts';

/** A funds row. A group has the fund it belongs to as parent_id (one level deep). */
export interface FundRow {
  id: number;
  parent_id: number | null;
  name: string;
  emoji: string | null;
  target_amount: number | null;
  /** 'YYYY-MM-DD': the first (or only) due date. */
  due_date: string | null;
  /** 0 = once, 12 = every year, ... */
  repeat_months: number;
  monthly_amount: number | null;
  starting_balance: number;
  sort_order: number;
  created_at: string;
}

/** What a fund edit saves. */
export interface FundFields {
  name: string;
  emoji: string | null;
  parent_id: number | null;
  target_amount: number | null;
  due_date: string | null;
  repeat_months: number;
  monthly_amount: number | null;
  starting_balance: number;
}

/** A fund_contributions row. allocation_id is set when it came from a month end. */
export interface ContributionRow {
  id: number;
  fund_id: number;
  date: string;
  amount: number;
  note: string | null;
  allocation_id: number | null;
  created_at: string;
}

/** An allocations row: one thing you did with a month's leftover. */
export interface AllocationRow {
  id: number;
  month: string;
  type: string;
  /** A goal, category, fund or account id, by type. */
  target_id: number | string | null;
  label: string;
  amount: number;
  applied_at: string;
}

/** Fund lookups (domains/funds/funds.ts, month end, the rule editor). */
export interface FundLookups {
  exists(id: number): boolean;
  /** The id back, if there is such a fund. */
  find(id: number): { id: number } | undefined;
  byId(id: number): FundRow | undefined;
  withParent(id: number): { id: number; parent_id: number | null } | undefined;
  hasGroups(id: number): boolean;
  groupIds(id: number): { id: number }[];
  /** Funds first, then groups, each by sort_order and name. */
  all(): FundRow[];
  /** Every fund and group, for labels like "Car › Registration". */
  names(): { id: number; parent_id: number | null; name: string; emoji: string | null }[];
}

/** Adding, changing and deleting funds (domains/funds/funds.ts). */
export interface FundEditStore {
  /** Returns the new fund's id. */
  insert(f: FundFields): number;
  update(f: FundFields, id: number): void;
  /** Their groups and contributions go with them; fund_id elsewhere is cleared (foreign keys). */
  removeAll(ids: number[]): void;
}

/** Money put in or taken out by hand (domains/funds/funds.ts). */
export interface ContributionsStore {
  /** Returns the new contribution's id. */
  insert(fundId: number, date: string, amount: number, note: string | null): number;
  byId(id: number): ContributionRow | undefined;
  remove(id: number): void;
  /** Per fund: everything put in, and what was put in from monthStart on. */
  totals(monthStart: string): { fund_id: number; total: number; this_month: number }[];
  /** The newest contributions to these funds. */
  forFunds(
    fundIds: number[],
    limit: number,
  ): Pick<ContributionRow, 'id' | 'fund_id' | 'date' | 'amount' | 'note' | 'allocation_id'>[];
}

/** Applying and undoing a month's leftover (domains/budget/budget.ts). */
export interface MonthEndStore {
  /** In the order they were applied. */
  forMonth(month: string): AllocationRow[];
  /** The same, in no set order (for undoing). */
  toUndo(month: string): AllocationRow[];
  count(month: string): number;
  /** Returns the new allocation's id. */
  record(month: string, type: string, targetId: number | string | null, label: string, amount: number): number;
  /** Puts an allocation's money into a fund. */
  contribute(fundId: number, date: string, amount: number, note: string, allocationId: number): void;
  /** Takes back the fund contributions a month's allocations made. */
  removeContributions(month: string): void;
  remove(month: string): void;
}

/** What month ends have put toward each goal (domains/funds/goals.ts). */
export interface GoalAllocationsStore {
  total(goalId: number): number;
}

/** Demo mode (domains/demo/demo.ts). */
export interface DemoFundsStore {
  any(): boolean;
}

export function fundsData(db: DatabaseSync) {
  const exists = db.prepare('SELECT 1 FROM funds WHERE id = ?');
  const find = db.prepare('SELECT id FROM funds WHERE id = ?');
  const byId = db.prepare('SELECT * FROM funds WHERE id = ?');
  const withParent = db.prepare('SELECT id, parent_id FROM funds WHERE id = ?');
  const hasGroups = db.prepare('SELECT 1 FROM funds WHERE parent_id = ?');
  const groupIds = db.prepare('SELECT id FROM funds WHERE parent_id = ?');
  const all = db.prepare('SELECT * FROM funds ORDER BY parent_id IS NOT NULL, sort_order, name');
  const names = db.prepare('SELECT id, parent_id, name, emoji FROM funds');

  const insert = db.prepare(
    `INSERT INTO funds (name, emoji, parent_id, target_amount, due_date, repeat_months, monthly_amount, starting_balance)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const update = db.prepare(
    `UPDATE funds SET name = ?, emoji = ?, parent_id = ?, target_amount = ?, due_date = ?, repeat_months = ?,
    monthly_amount = ?, starting_balance = ? WHERE id = ?`,
  );
  const removeAll = db.prepare('DELETE FROM funds WHERE id IN (SELECT value FROM json_each(?))');

  const contributionInsert = db.prepare(
    'INSERT INTO fund_contributions (fund_id, date, amount, note) VALUES (?, ?, ?, ?)',
  );
  const contributionById = db.prepare('SELECT * FROM fund_contributions WHERE id = ?');
  const contributionRemove = db.prepare('DELETE FROM fund_contributions WHERE id = ?');
  const contributionTotals = db.prepare(
    `SELECT fund_id, SUM(amount) AS total,
      SUM(CASE WHEN date >= ? THEN amount ELSE 0 END) AS this_month
    FROM fund_contributions GROUP BY fund_id`,
  );
  const contributionsFor = db.prepare(
    `SELECT id, fund_id, date, amount, note, allocation_id FROM fund_contributions
    WHERE fund_id IN (SELECT value FROM json_each(?)) ORDER BY date DESC, id DESC LIMIT ?`,
  );

  const allocationsFor = db.prepare('SELECT * FROM allocations WHERE month = ? ORDER BY id');
  const allocationsToUndo = db.prepare('SELECT * FROM allocations WHERE month = ?');
  const allocationCount = db.prepare('SELECT COUNT(*) AS n FROM allocations WHERE month = ?');
  const allocationRecord = db.prepare(
    'INSERT INTO allocations (month, type, target_id, label, amount) VALUES (?, ?, ?, ?, ?)',
  );
  const allocationContribute = db.prepare(
    'INSERT INTO fund_contributions (fund_id, date, amount, note, allocation_id) VALUES (?, ?, ?, ?, ?)',
  );
  const allocationContributionsRemove = db.prepare(
    'DELETE FROM fund_contributions WHERE allocation_id IN (SELECT id FROM allocations WHERE month = ?)',
  );
  const allocationsRemove = db.prepare('DELETE FROM allocations WHERE month = ?');

  const goalTotal = db.prepare(
    "SELECT COALESCE(SUM(amount), 0) AS s FROM allocations WHERE type = 'goal' AND target_id = ?",
  );

  const demoAny = db.prepare('SELECT 1 FROM funds');

  return {
    read: {
      exists: (id) => Boolean(exists.get(id)),
      find: (id) => row<{ id: number }>(find.get(id)),
      byId: (id) => row<FundRow>(byId.get(id)),
      withParent: (id) => row<{ id: number; parent_id: number | null }>(withParent.get(id)),
      hasGroups: (id) => Boolean(hasGroups.get(id)),
      groupIds: (id) => rows<{ id: number }>(groupIds.all(id)),
      all: () => rows<FundRow>(all.all()),
      names: () => rows<{ id: number; parent_id: number | null; name: string; emoji: string | null }>(names.all()),
    },
    edit: {
      insert: (f) =>
        Number(
          insert.run(
            f.name,
            f.emoji,
            f.parent_id,
            f.target_amount,
            f.due_date,
            f.repeat_months,
            f.monthly_amount,
            f.starting_balance,
          ).lastInsertRowid,
        ),
      update(f, id) {
        update.run(
          f.name,
          f.emoji,
          f.parent_id,
          f.target_amount,
          f.due_date,
          f.repeat_months,
          f.monthly_amount,
          f.starting_balance,
          id,
        );
      },
      removeAll: (ids) => void removeAll.run(JSON.stringify(ids)),
    },
    contributions: {
      insert: (fundId, date, amount, note) =>
        Number(contributionInsert.run(fundId, date, amount, note).lastInsertRowid),
      byId: (id) => row<ContributionRow>(contributionById.get(id)),
      remove: (id) => void contributionRemove.run(id),
      totals: (monthStart) =>
        rows<{ fund_id: number; total: number; this_month: number }>(contributionTotals.all(monthStart)),
      forFunds: (fundIds, limit) =>
        rows<Pick<ContributionRow, 'id' | 'fund_id' | 'date' | 'amount' | 'note' | 'allocation_id'>>(
          contributionsFor.all(JSON.stringify(fundIds), limit),
        ),
    },
    monthEnd: {
      forMonth: (month) => rows<AllocationRow>(allocationsFor.all(month)),
      toUndo: (month) => rows<AllocationRow>(allocationsToUndo.all(month)),
      count: (month) => allocationCount.get(month).n as number,
      record: (month, type, targetId, label, amount) =>
        Number(allocationRecord.run(month, type, targetId, label, amount).lastInsertRowid),
      contribute(fundId, date, amount, note, allocationId) {
        allocationContribute.run(fundId, date, amount, note, allocationId);
      },
      removeContributions: (month) => void allocationContributionsRemove.run(month),
      remove: (month) => void allocationsRemove.run(month),
    },
    goalAllocations: {
      total: (goalId) => goalTotal.get(goalId).s as number,
    },
    demo: {
      any: () => Boolean(demoAny.get()),
    },
  } satisfies {
    read: FundLookups;
    edit: FundEditStore;
    contributions: ContributionsStore;
    monthEnd: MonthEndStore;
    goalAllocations: GoalAllocationsStore;
    demo: DemoFundsStore;
  };
}
