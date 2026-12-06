// Savings goals, the emergency fund among them. Each kind of caller gets its
// own part: lookups, goal edits from the Goals tab, month end (which credits
// goals and suggests what they need), the emergency fund made on first start,
// and demo data. Statements run inside whatever transaction() the caller has
// open, as before.
import type { DatabaseSync } from 'node:sqlite';
import { row, rows } from '../rows.ts';

/** A goals row. */
export interface GoalRow {
  id: number;
  name: string;
  /** null for the emergency fund = work it out from spending. */
  target_amount: number | null;
  saved_amount: number;
  /** 'YYYY-MM-DD', optional. */
  target_date: string | null;
  is_emergency_fund: number;
  created_at: string;
}

/** Lookups (domains/funds/goals.ts). */
export interface GoalLookups {
  byId(id: number): GoalRow | undefined;
  /** The emergency fund first, then by target date (none last). */
  all(): GoalRow[];
}

/** Adding, changing and deleting goals (domains/funds/goals.ts). */
export interface GoalEditStore {
  /** Returns the new goal's id. */
  insert(name: string, targetAmount: number | null, targetDate: string | null, savedAmount: number): number;
  update(name: string, targetAmount: number | null, targetDate: string | null, savedAmount: number, id: number): void;
  remove(id: number): void;
}

/** Month end (domains/budget/budget.ts): what goals need, and crediting what you put toward them. */
export interface GoalsMonthEndStore {
  emergencyFund(): GoalRow | undefined;
  /** Other goals not reached yet, by target date (none last). */
  unfinished(): GoalRow[];
  credit(amount: number, id: number | string): void;
  /** Takes back a credit (undoing a month end). */
  debit(amount: number, id: number | string): void;
}

/** The emergency fund made on first start (openDatabase in db/index.ts). */
export interface GoalSeedStore {
  emergencyFundCount(): number;
  insertEmergencyFund(): void;
}

/** Demo mode (domains/demo/demo.ts). */
export interface DemoGoalsStore {
  hasJapanTrip(): boolean;
  insertJapanTrip(targetDate: string): void;
  /** Puts 2500 in the emergency fund, unless it has money already. */
  fillEmergencyFund(): void;
}

export function goalsData(db: DatabaseSync) {
  const byId = db.prepare('SELECT * FROM goals WHERE id = ?');
  const all = db.prepare('SELECT * FROM goals ORDER BY is_emergency_fund DESC, target_date IS NULL, target_date, id');

  const insert = db.prepare('INSERT INTO goals (name, target_amount, target_date, saved_amount) VALUES (?, ?, ?, ?)');
  const update = db.prepare(
    'UPDATE goals SET name = ?, target_amount = ?, target_date = ?, saved_amount = ? WHERE id = ?',
  );
  const remove = db.prepare('DELETE FROM goals WHERE id = ?');

  const emergencyFund = db.prepare('SELECT * FROM goals WHERE is_emergency_fund = 1');
  const unfinished = db.prepare(`
    SELECT * FROM goals WHERE is_emergency_fund = 0 AND target_amount > saved_amount
    ORDER BY target_date IS NULL, target_date`);
  const credit = db.prepare('UPDATE goals SET saved_amount = saved_amount + ? WHERE id = ?');
  const debit = db.prepare('UPDATE goals SET saved_amount = saved_amount - ? WHERE id = ?');

  const seedCount = db.prepare('SELECT COUNT(*) AS n FROM goals WHERE is_emergency_fund = 1');
  const seedInsert = db.prepare("INSERT INTO goals (name, is_emergency_fund) VALUES ('Emergency fund', 1)");

  const demoHasJapanTrip = db.prepare("SELECT 1 FROM goals WHERE name = 'Japan trip'");
  const demoInsertJapanTrip = db.prepare(
    "INSERT INTO goals (name, target_amount, saved_amount, target_date) VALUES ('Japan trip', 4000, 800, ?)",
  );
  const demoFillEmergencyFund = db.prepare(
    'UPDATE goals SET saved_amount = 2500 WHERE is_emergency_fund = 1 AND saved_amount = 0',
  );

  return {
    read: {
      byId: (id) => row<GoalRow>(byId.get(id)),
      all: () => rows<GoalRow>(all.all()),
    },
    edit: {
      insert: (name, targetAmount, targetDate, savedAmount) =>
        Number(insert.run(name, targetAmount, targetDate, savedAmount).lastInsertRowid),
      update(name, targetAmount, targetDate, savedAmount, id) {
        update.run(name, targetAmount, targetDate, savedAmount, id);
      },
      remove: (id) => void remove.run(id),
    },
    monthEnd: {
      emergencyFund: () => row<GoalRow>(emergencyFund.get()),
      unfinished: () => rows<GoalRow>(unfinished.all()),
      credit: (amount, id) => void credit.run(amount, id),
      debit: (amount, id) => void debit.run(amount, id),
    },
    seed: {
      emergencyFundCount: () => seedCount.get().n as number,
      insertEmergencyFund: () => void seedInsert.run(),
    },
    demo: {
      hasJapanTrip: () => Boolean(demoHasJapanTrip.get()),
      insertJapanTrip: (targetDate) => void demoInsertJapanTrip.run(targetDate),
      fillEmergencyFund: () => void demoFillEmergencyFund.run(),
    },
  } satisfies {
    read: GoalLookups;
    edit: GoalEditStore;
    monthEnd: GoalsMonthEndStore;
    seed: GoalSeedStore;
    demo: DemoGoalsStore;
  };
}
