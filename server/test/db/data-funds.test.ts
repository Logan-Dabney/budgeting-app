import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildStores } from '../wiring.ts';
import type { FundFields } from '../../src/db/types/fund.ts';

function setup() {
  const db = openDatabase(':memory:');
  const stores = buildStores(db);
  const count = (sql: string, ...args: (string | number)[]) => db.prepare(sql).get(...args)?.n as number;
  return {
    db,
    funds: stores.funds,
    contributions: stores.fundContributions,
    allocations: stores.allocations,
    goals: stores.goals,
    count,
  };
}

const fields = (over: Partial<FundFields> = {}): FundFields => ({
  name: 'Car',
  emoji: '🚗',
  parent_id: null,
  target_amount: null,
  due_date: null,
  repeat_months: 0,
  monthly_amount: null,
  starting_balance: 0,
  ...over,
});

test('funds: add, look up, change, list and delete with their groups', () => {
  const { db, funds, count } = setup();
  const car = funds.insertFund(fields());
  const reg = funds.insertFund(
    fields({
      name: 'Registration',
      emoji: null,
      parent_id: car,
      target_amount: 180,
      due_date: '2027-04-15',
      repeat_months: 12,
      starting_balance: 90,
    }),
  );
  const xmas = funds.insertFund(fields({ name: 'Christmas', emoji: '🎄', monthly_amount: 50 }));

  assert.equal(funds.hasFund(car), true);
  assert.equal(funds.hasFund(9999), false);
  assert.equal(funds.getFundById(car)?.id, car);
  assert.equal(funds.getFundById(9999), undefined);
  assert.deepEqual([funds.getFundById(reg)?.id, funds.getFundById(reg)?.parent_id], [reg, car]);
  assert.equal(funds.getFundGroupIds(car).length > 0, true);
  assert.equal(funds.getFundGroupIds(reg).length > 0, false);
  assert.deepEqual(funds.getFundGroupIds(car), [reg]);
  const saved = funds.getFundById(reg);
  assert.ok(saved);
  assert.deepEqual(
    [saved.name, saved.parent_id, saved.target_amount, saved.due_date, saved.repeat_months, saved.starting_balance],
    ['Registration', car, 180, '2027-04-15', 12, 90],
  );
  // Funds before groups, then by name.
  assert.deepEqual(
    funds.getFundsInDisplayOrder().map((f) => f.name),
    ['Car', 'Christmas', 'Registration'],
  );

  funds.updateFund(xmas, fields({ name: 'Holidays', emoji: '🎁', target_amount: 800, due_date: '2027-12-20' }));
  assert.deepEqual(
    { ...db.prepare('SELECT name, emoji, target_amount, due_date, monthly_amount FROM funds WHERE id = ?').get(xmas) },
    { name: 'Holidays', emoji: '🎁', target_amount: 800, due_date: '2027-12-20', monthly_amount: null },
  );

  db.prepare("INSERT INTO fund_contributions (fund_id, date, amount) VALUES (?, '2026-12-01', 20)").run(reg);
  funds.deleteFunds([car, reg]);
  assert.equal(count('SELECT COUNT(*) AS n FROM funds'), 1);
  assert.equal(count('SELECT COUNT(*) AS n FROM fund_contributions'), 0, 'contributions go with the fund');
  assert.equal(funds.getFundsInDisplayOrder().length, 1);
  funds.deleteFunds([xmas]);
  assert.equal(funds.getFundsInDisplayOrder().length, 0);
});

test('contributions: add, look up, totals per fund, newest first for a fund and its groups, remove', () => {
  const { funds, contributions } = setup();
  const car = funds.insertFund(fields());
  const reg = funds.insertFund(fields({ name: 'Registration', parent_id: car }));
  const other = funds.insertFund(fields({ name: 'Christmas' }));

  const a = contributions.insertFundContribution({
    fund_id: car,
    date: '2026-11-15',
    amount: 100,
    note: 'start',
    allocation_id: null,
  });
  const b = contributions.insertFundContribution({
    fund_id: reg,
    date: '2026-12-02',
    amount: 40,
    note: null,
    allocation_id: null,
  });
  const c = contributions.insertFundContribution({
    fund_id: car,
    date: '2026-12-05',
    amount: -25,
    note: null,
    allocation_id: null,
  });
  contributions.insertFundContribution({
    fund_id: other,
    date: '2026-12-01',
    amount: 10,
    note: null,
    allocation_id: null,
  });

  const first = contributions.getFundContributionById(a);
  assert.ok(first);
  assert.deepEqual(
    [first.fund_id, first.date, first.amount, first.note, first.allocation_id],
    [car, '2026-11-15', 100, 'start', null],
  );
  assert.deepEqual(
    contributions.getFundContributionTotals('2026-12-01').map((t) => ({ ...t })),
    [
      { fund_id: car, total: 75, this_month: -25 },
      { fund_id: reg, total: 40, this_month: 40 },
      { fund_id: other, total: 10, this_month: 10 },
    ],
  );
  assert.deepEqual(
    contributions.getFundContributionsNewestFirst([car, reg], 100).map((x) => x.id),
    [c, b, a],
  );
  assert.deepEqual(
    contributions.getFundContributionsNewestFirst([car, reg], 2).map((x) => x.id),
    [c, b],
  );

  contributions.deleteFundContribution(b);
  assert.equal(contributions.getFundContributionById(b), undefined);
});

test('month end: record, put money in a fund, credit a goal, then undo', () => {
  const { funds, contributions, allocations, goals, count } = setup();
  const car = funds.insertFund(fields());
  const trip = goals.insertGoal({ name: 'Trip', target_amount: 1000, target_date: '2027-06-01', saved_amount: 100 });

  assert.equal(allocations.countAllocationsForMonth('2026-11'), 0);
  const toFund = allocations.insertAllocation({
    month: '2026-11',
    type: 'fund',
    target_id: car,
    label: 'Car',
    amount: 50,
  });
  contributions.insertFundContribution({
    fund_id: car,
    date: '2026-12-01',
    amount: 50,
    note: 'From 2026-11 leftover',
    allocation_id: toFund,
  });
  allocations.insertAllocation({ month: '2026-11', type: 'goal', target_id: trip, label: 'Trip', amount: 200 });
  goals.creditGoal(trip, 200);
  allocations.insertAllocation({ month: '2026-10', type: 'goal', target_id: trip, label: 'Trip', amount: 30 });

  assert.equal(allocations.countAllocationsForMonth('2026-11'), 2);
  assert.deepEqual(
    allocations.getAllocationsForMonthInAppliedOrder('2026-11').map((x) => [x.type, x.target_id, x.label, x.amount]),
    [
      ['fund', car, 'Car', 50],
      ['goal', trip, 'Trip', 200],
    ],
  );
  assert.equal(allocations.getGoalAllocationTotal(trip), 230);
  assert.equal(allocations.getGoalAllocationTotal(9999), 0);
  assert.equal(goals.getGoalById(trip)?.saved_amount, 300);
  assert.equal(
    count('SELECT COUNT(*) AS n FROM fund_contributions WHERE allocation_id = ? AND fund_id = ?', toFund, car),
    1,
  );

  goals.debitGoal(trip, 200);
  contributions.deleteMonthEndFundContributions('2026-11');
  // Checked before the allocations go, whose foreign key would also remove them.
  assert.equal(count('SELECT COUNT(*) AS n FROM fund_contributions'), 0);
  allocations.deleteAllocationsForMonth('2026-11');
  assert.equal(goals.getGoalById(trip)?.saved_amount, 100);
  assert.equal(count('SELECT COUNT(*) AS n FROM fund_contributions'), 0);
  assert.equal(count("SELECT COUNT(*) AS n FROM allocations WHERE month = '2026-11'"), 0);
  assert.equal(count("SELECT COUNT(*) AS n FROM allocations WHERE month = '2026-10'"), 1, 'other months stay');
});

test('goals: the emergency fund is seeded once, then add, list, change and delete', () => {
  const { db, goals } = setup();
  assert.equal(goals.countEmergencyFunds(), 1);
  const ef = goals.getEmergencyFund();
  assert.ok(ef);
  assert.equal(ef.name, 'Emergency fund');
  assert.equal(ef.is_emergency_fund, 1);

  const later = goals.insertGoal({ name: 'Car', target_amount: 5000, target_date: '2028-01-01', saved_amount: 0 });
  const sooner = goals.insertGoal({ name: 'Trip', target_amount: 1000, target_date: '2027-06-01', saved_amount: 100 });
  const open = goals.insertGoal({ name: 'Someday', target_amount: 300, target_date: null, saved_amount: 0 });
  const done = goals.insertGoal({ name: 'Done', target_amount: 50, target_date: '2027-01-01', saved_amount: 50 });
  assert.deepEqual(
    goals.getGoalsInDisplayOrder().map((g) => g.id),
    [ef.id, done, sooner, later, open],
  );
  assert.deepEqual(
    goals.getUnfinishedGoalsByTargetDate().map((g) => g.id),
    [sooner, later, open],
  );

  goals.updateGoal(sooner, { name: 'Japan', target_amount: 1200, target_date: '2027-07-01', saved_amount: 150 });
  assert.deepEqual(
    { ...db.prepare('SELECT name, target_amount, target_date, saved_amount FROM goals WHERE id = ?').get(sooner) },
    { name: 'Japan', target_amount: 1200, target_date: '2027-07-01', saved_amount: 150 },
  );
  goals.deleteGoal(sooner);
  assert.equal(goals.getGoalById(sooner), undefined);

  goals.insertEmergencyFund();
  assert.equal(goals.countEmergencyFunds(), 2);
});

test('insertFund and insertGoal store every column they are given', () => {
  const { db, funds, goals } = setup();
  const car = funds.insertFund(fields());
  const fund = fields({
    name: 'Tires',
    emoji: '🛞',
    parent_id: car,
    target_amount: 600,
    due_date: '2027-03-01',
    repeat_months: 24,
    monthly_amount: 25,
    starting_balance: 40,
  });
  const id = funds.insertFund(fund);
  assert.deepEqual(
    {
      ...db
        .prepare(
          'SELECT name, emoji, parent_id, target_amount, due_date, repeat_months, monthly_amount, starting_balance FROM funds WHERE id = ?',
        )
        .get(id),
    },
    fund,
  );

  const goal = { name: 'Boat', target_amount: 9000, target_date: '2029-05-01', saved_amount: 75 };
  const goalId = goals.insertGoal(goal);
  assert.deepEqual(
    { ...db.prepare('SELECT name, target_amount, target_date, saved_amount FROM goals WHERE id = ?').get(goalId) },
    goal,
  );
});

test('updateFund saves every column it is given', () => {
  const { db, funds } = setup();
  const car = funds.insertFund(fields());
  const id = funds.insertFund(fields({ name: 'Old' }));
  const fund = fields({
    name: 'New',
    emoji: '🧾',
    parent_id: car,
    target_amount: 250,
    due_date: '2027-09-09',
    repeat_months: 6,
    monthly_amount: 35,
    starting_balance: 120,
  });
  funds.updateFund(id, fund);
  assert.deepEqual(
    {
      ...db
        .prepare(
          'SELECT name, emoji, parent_id, target_amount, due_date, repeat_months, monthly_amount, starting_balance FROM funds WHERE id = ?',
        )
        .get(id),
    },
    fund,
  );
  assert.equal(funds.getFundById(car)?.name, 'Car', 'only that fund');
});
