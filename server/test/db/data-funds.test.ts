import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, createData } from '../../src/db/index.ts';
import type { FundFields } from '../../src/db/data/funds.ts';

function setup() {
  const db = openDatabase(':memory:');
  const data = createData(db);
  const count = (sql: string, ...args: (string | number)[]) => db.prepare(sql).get(...args).n as number;
  return { db, funds: data.funds, goals: data.goals, count };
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
  const car = funds.edit.insert(fields());
  const reg = funds.edit.insert(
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
  const xmas = funds.edit.insert(fields({ name: 'Christmas', emoji: '🎄', monthly_amount: 50 }));

  assert.equal(funds.read.exists(car), true);
  assert.equal(funds.read.exists(9999), false);
  assert.deepEqual({ ...funds.read.find(car) }, { id: car });
  assert.equal(funds.read.find(9999), undefined);
  assert.deepEqual({ ...funds.read.withParent(reg) }, { id: reg, parent_id: car });
  assert.equal(funds.read.hasGroups(car), true);
  assert.equal(funds.read.hasGroups(reg), false);
  assert.deepEqual(
    funds.read.groupIds(car).map((g) => g.id),
    [reg],
  );
  const saved = funds.read.byId(reg);
  assert.deepEqual(
    [saved.name, saved.parent_id, saved.target_amount, saved.due_date, saved.repeat_months, saved.starting_balance],
    ['Registration', car, 180, '2027-04-15', 12, 90],
  );
  // Funds before groups, then by name.
  assert.deepEqual(
    funds.read.all().map((f) => f.name),
    ['Car', 'Christmas', 'Registration'],
  );
  assert.deepEqual(
    { ...funds.read.names().find((f) => f.id === reg) },
    { id: reg, parent_id: car, name: 'Registration', emoji: null },
  );

  funds.edit.update(fields({ name: 'Holidays', emoji: '🎁', target_amount: 800, due_date: '2027-12-20' }), xmas);
  assert.deepEqual(
    { ...db.prepare('SELECT name, emoji, target_amount, due_date, monthly_amount FROM funds WHERE id = ?').get(xmas) },
    { name: 'Holidays', emoji: '🎁', target_amount: 800, due_date: '2027-12-20', monthly_amount: null },
  );

  db.prepare("INSERT INTO fund_contributions (fund_id, date, amount) VALUES (?, '2026-12-01', 20)").run(reg);
  funds.edit.removeAll([car, reg]);
  assert.equal(count('SELECT COUNT(*) AS n FROM funds'), 1);
  assert.equal(count('SELECT COUNT(*) AS n FROM fund_contributions'), 0, 'contributions go with the fund');
  assert.equal(funds.demo.any(), true);
  funds.edit.removeAll([xmas]);
  assert.equal(funds.demo.any(), false);
});

test('contributions: add, look up, totals per fund, newest first for a fund and its groups, remove', () => {
  const { funds } = setup();
  const car = funds.edit.insert(fields());
  const reg = funds.edit.insert(fields({ name: 'Registration', parent_id: car }));
  const other = funds.edit.insert(fields({ name: 'Christmas' }));

  const a = funds.contributions.insert(car, '2026-11-15', 100, 'start');
  const b = funds.contributions.insert(reg, '2026-12-02', 40, null);
  const c = funds.contributions.insert(car, '2026-12-05', -25, null);
  funds.contributions.insert(other, '2026-12-01', 10, null);

  const first = funds.contributions.byId(a);
  assert.deepEqual(
    [first.fund_id, first.date, first.amount, first.note, first.allocation_id],
    [car, '2026-11-15', 100, 'start', null],
  );
  assert.deepEqual(
    funds.contributions.totals('2026-12-01').map((t) => ({ ...t })),
    [
      { fund_id: car, total: 75, this_month: -25 },
      { fund_id: reg, total: 40, this_month: 40 },
      { fund_id: other, total: 10, this_month: 10 },
    ],
  );
  assert.deepEqual(
    funds.contributions.forFunds([car, reg], 100).map((x) => x.id),
    [c, b, a],
  );
  assert.deepEqual(
    funds.contributions.forFunds([car, reg], 2).map((x) => x.id),
    [c, b],
  );

  funds.contributions.remove(b);
  assert.equal(funds.contributions.byId(b), undefined);
});

test('month end: record, put money in a fund, credit a goal, then undo', () => {
  const { funds, goals, count } = setup();
  const car = funds.edit.insert(fields());
  const trip = goals.edit.insert('Trip', 1000, '2027-06-01', 100);

  assert.equal(funds.monthEnd.count('2026-11'), 0);
  const toFund = funds.monthEnd.record('2026-11', 'fund', car, 'Car', 50);
  funds.monthEnd.contribute(car, '2026-12-01', 50, 'From 2026-11 leftover', toFund);
  funds.monthEnd.record('2026-11', 'goal', trip, 'Trip', 200);
  goals.monthEnd.credit(200, trip);
  funds.monthEnd.record('2026-10', 'goal', trip, 'Trip', 30);

  assert.equal(funds.monthEnd.count('2026-11'), 2);
  assert.deepEqual(
    funds.monthEnd.forMonth('2026-11').map((x) => [x.type, x.target_id, x.label, x.amount]),
    [
      ['fund', car, 'Car', 50],
      ['goal', trip, 'Trip', 200],
    ],
  );
  assert.equal(funds.monthEnd.toUndo('2026-11').length, 2);
  assert.equal(funds.goalAllocations.total(trip), 230);
  assert.equal(funds.goalAllocations.total(9999), 0);
  assert.equal(goals.read.byId(trip).saved_amount, 300);
  assert.equal(
    count('SELECT COUNT(*) AS n FROM fund_contributions WHERE allocation_id = ? AND fund_id = ?', toFund, car),
    1,
  );

  goals.monthEnd.debit(200, trip);
  funds.monthEnd.removeContributions('2026-11');
  // Checked before the allocations go, whose foreign key would also remove them.
  assert.equal(count('SELECT COUNT(*) AS n FROM fund_contributions'), 0);
  funds.monthEnd.remove('2026-11');
  assert.equal(goals.read.byId(trip).saved_amount, 100);
  assert.equal(count('SELECT COUNT(*) AS n FROM fund_contributions'), 0);
  assert.equal(count("SELECT COUNT(*) AS n FROM allocations WHERE month = '2026-11'"), 0);
  assert.equal(count("SELECT COUNT(*) AS n FROM allocations WHERE month = '2026-10'"), 1, 'other months stay');
});

test('goals: the emergency fund is seeded once, then add, list, change and delete', () => {
  const { db, goals } = setup();
  assert.equal(goals.seed.emergencyFundCount(), 1);
  const ef = goals.monthEnd.emergencyFund();
  assert.equal(ef.name, 'Emergency fund');
  assert.equal(ef.is_emergency_fund, 1);

  const later = goals.edit.insert('Car', 5000, '2028-01-01', 0);
  const sooner = goals.edit.insert('Trip', 1000, '2027-06-01', 100);
  const open = goals.edit.insert('Someday', 300, null, 0);
  const done = goals.edit.insert('Done', 50, '2027-01-01', 50);
  assert.deepEqual(
    goals.read.all().map((g) => g.id),
    [ef.id, done, sooner, later, open],
  );
  assert.deepEqual(
    goals.monthEnd.unfinished().map((g) => g.id),
    [sooner, later, open],
  );

  goals.edit.update('Japan', 1200, '2027-07-01', 150, sooner);
  assert.deepEqual(
    { ...db.prepare('SELECT name, target_amount, target_date, saved_amount FROM goals WHERE id = ?').get(sooner) },
    { name: 'Japan', target_amount: 1200, target_date: '2027-07-01', saved_amount: 150 },
  );
  goals.edit.remove(sooner);
  assert.equal(goals.read.byId(sooner), undefined);

  goals.seed.insertEmergencyFund();
  assert.equal(goals.seed.emergencyFundCount(), 2);
});

test('goals demo: the Japan trip once, and money in an empty emergency fund', () => {
  const { db, goals } = setup();
  const saved = () => db.prepare('SELECT saved_amount FROM goals WHERE is_emergency_fund = 1').get().saved_amount;
  assert.equal(goals.demo.hasJapanTrip(), false);
  goals.demo.insertJapanTrip('2027-08-01');
  assert.equal(goals.demo.hasJapanTrip(), true);
  assert.deepEqual(
    { ...db.prepare("SELECT target_amount, saved_amount, target_date FROM goals WHERE name = 'Japan trip'").get() },
    { target_amount: 4000, saved_amount: 800, target_date: '2027-08-01' },
  );
  goals.demo.fillEmergencyFund();
  assert.equal(saved(), 2500);
  db.prepare('UPDATE goals SET saved_amount = 10 WHERE is_emergency_fund = 1').run();
  goals.demo.fillEmergencyFund();
  assert.equal(saved(), 10);
});
