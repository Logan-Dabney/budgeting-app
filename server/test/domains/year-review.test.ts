import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { scheduledTick } from '../../src/jobs/scheduler.ts';
import { shiftMonth } from '../../src/utils/dates.ts';
import type { ReportAlert } from '../../src/domains/insights/types/monthly-report.ts';
import { buildTestWiring, tickDeps } from '../wiring.ts';

const GROCERIES = ['FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES'] as const;
const RENT = ['RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_RENT'] as const;

/** A database with one bank, linked in 2024, and helpers to fill it. */
function setup({ now = '2027-01-02T17:00:00Z' }: { now?: string } = {}) {
  const db = openDatabase(':memory:');
  db.exec(`INSERT INTO items (item_id, access_token_enc, institution_name, created_at)
      VALUES ('i', 'x', 'Ent', '2026-12-02 12:00:00');
    INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current, added_at)
      VALUES ('chk', 'i', 'Checking', 'depository', 'checking', 2000, '2026-12-02 12:00:00');`);
  const clock = { now };
  const wiring = buildTestWiring(db, { config: { timezone: 'America/Denver' }, now: () => new Date(clock.now) });
  let n = 0;
  const add = (
    date: string,
    merchant: string | null,
    amount: number,
    [primary, detailed]: readonly [string, string?] = ['GENERAL_MERCHANDISE'],
    { account = 'chk', name = merchant?.toUpperCase() ?? '' } = {},
  ) => {
    const id = `t${++n}`;
    db.prepare(
      `INSERT INTO transactions (transaction_id, account_id, date, name, merchant_name, amount,
        plaid_category_primary, plaid_category_detailed) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, account, date, name, merchant, amount, primary, detailed ?? null);
    return id;
  };
  /** Pay, rent and groceries for each month from one to another. */
  const live = (
    from: string,
    to: string,
    { pay = 4000, rent = 1500, groceries = 300, landlord = 'Maple Court' } = {},
  ) => {
    for (let m = from; m <= to; m = shiftMonth(m, 1)) {
      add(`${m}-01`, 'Acme Payroll', -pay, ['INCOME']);
      add(`${m}-01`, landlord, rent, RENT);
      add(`${m}-10`, 'King Soopers', groceries, GROCERIES);
    }
  };
  const snapshot = (date: string, cash: number) =>
    db
      .prepare(
        `INSERT INTO net_worth_snapshots (date, cash, investments, other_assets, liabilities, net_worth)
         VALUES (?, ?, 0, 0, 0, ?)`,
      )
      .run(date, cash, cash);
  const sort = () => wiring.services.ruleService.categorizeAllTransactions();
  const review = (year = 2026, today = '2027-01-02') => {
    sort();
    return wiring.services.yearReviewService.getYearReview(year, today);
  };
  const sent: ReportAlert[] = [];
  const tick = (iso: string) => {
    clock.now = iso;
    return scheduledTick({
      ...tickDeps(wiring),
      pushService: {
        sendAlerts: async (alerts: unknown[]) => {
          sent.push(...(alerts as ReportAlert[]));
          return { sent: alerts.length };
        },
      } as never,
      getConfig: () => ({}) as never,
    });
  };
  return { db, ...wiring, add, live, snapshot, sort, review, sent, tick };
}

test('a year adds up its months and compares them with the year before', () => {
  const s = setup();
  s.live('2025-01', '2025-12', { groceries: 400 });
  s.live('2026-01', '2026-12', { groceries: 300 });
  s.add('2026-08-09', 'Hilton', 1100, ['TRAVEL']);
  const r = s.review();
  assert.equal(r.months.length, 12);
  assert.deepEqual(r.months[7], {
    month: '2026-08',
    income: 4000,
    spent: 2900,
    leftover: 1100,
    from_funds: 0,
    uncategorized_in: 0,
  });
  assert.equal(r.totals.income, 48000);
  assert.equal(r.totals.spent, 12 * 1800 + 1100);
  assert.equal(r.totals.leftover, 48000 - 22700);
  assert.equal(r.totals.leftover_pct, 53);
  assert.equal(r.totals.leftover_pct_from, '2026-01');
  assert.equal(r.totals.bills, 12 * 1500 + 12 * 300); // the same groceries on the same day look like a bill
  assert.equal(r.short_history, null);
  assert.equal(r.is_current, false);

  assert.equal(r.comparison?.is_whole, true);
  assert.equal(r.comparison?.previous_spent, 12 * 1900);
  assert.deepEqual(
    r.comparison?.changes.map((c) => c.text),
    ['$1,100 on Travel; nothing in 2025', '25% less on Groceries ($3,600 vs $4,800)'],
  );
  const groceries = r.categories.find((c) => c.name === 'Groceries');
  assert.equal(groceries?.monthly_average, 300);
  assert.equal(groceries?.previous_spent, 4800);
  assert.equal(
    r.headline,
    'You brought in $48,000 and spent $22,700, with $25,300 (53%) left over. You spent $100 less than in 2025.',
  );
  assert.equal(
    r.categories.reduce((sum, c) => sum + c.spent, 0),
    r.totals.spent,
  );
});

test('what a sinking fund paid is spending, unlike in the monthly reports', () => {
  const s = setup();
  s.live('2026-01', '2026-12');
  const id = s.add('2026-04-18', 'State Farm', 650, ['TRANSPORTATION']);
  s.sort();
  s.db.exec("INSERT INTO funds (name) VALUES ('Car insurance')");
  s.db.prepare("UPDATE transactions SET fund_id = 1, fund_source = 'user' WHERE transaction_id = ?").run(id);
  const r = s.review();
  assert.equal(r.totals.from_funds, 650);
  assert.equal(r.months[3].from_funds, 650);
  assert.equal(r.totals.spent, 12 * 1800 + 650);
  assert.equal(r.categories.find((c) => c.name === 'Transportation')?.spent, 650);
  const report = s.services.monthlyReportService.getMonthlyReport('2026-04', '2027-01-02');
  assert.equal(report.totals.leftover - r.months[3].leftover, 650);
});

test('money in without a category is neither income nor less spending, and too much of it hides the percent', () => {
  const s = setup();
  s.live('2026-01', '2026-12');
  s.add('2026-03-05', 'Mystery Deposit', -2000, ['OTHER']);
  let r = s.review();
  assert.equal(r.totals.uncategorized_in, 2000);
  assert.equal(r.totals.income, 48000);
  assert.equal(r.totals.spent, 12 * 1800);
  assert.equal(r.categories.find((c) => c.name === 'Uncategorized')?.spent ?? 0, 0);
  assert.equal(r.totals.leftover_pct, 55);
  s.add('2026-05-05', 'Mystery Deposit', -1000, ['OTHER']);
  r = s.review();
  assert.equal(r.totals.leftover_pct, null);
  // March has the most of it, so sorting starts there.
  const id = s.db.prepare("SELECT id FROM categories WHERE name = 'Uncategorized'").get()?.id;
  assert.deepEqual(r.uncategorized, { category_id: id, month: '2026-03' });
  assert.match(
    r.headline,
    /with \$26,400 left over\. \$3,000 came in without a category, so it isn't counted as income\./,
  );
  // It isn't a place you spent money at, either.
  assert.ok(!r.top_places.some((p) => p.name === 'Mystery Deposit'));
});

test('a bill that stopped during the year, or changed since, is still a bill', () => {
  const s = setup();
  s.live('2025-10', '2026-06', { landlord: 'Maple Court' });
  s.live('2026-07', '2026-12', { landlord: 'Birch Lofts', rent: 1700 });
  s.add('2026-07-03', 'IKEA', 680);
  // Rent that varies through 2027 no longer looks like one from there.
  for (let i = 1; i <= 11; i++) s.add(`2027-${String(i).padStart(2, '0')}-01`, 'Birch Lofts', 1700 + i * 37, RENT);
  const r = s.review(2026, '2027-12-01');
  assert.deepEqual(
    r.biggest.map((b) => b.name),
    ['IKEA'],
  );
  assert.ok(!r.top_places.some((p) => /Maple|Birch/.test(p.name)));
});

test('a purchase refunded in full is left out, and a place is one place under every spelling', () => {
  const s = setup();
  s.live('2026-01', '2026-12');
  s.add('2026-02-03', 'Best Buy', 900);
  s.add('2026-02-20', 'Best Buy', -900);
  s.add('2026-03-03', 'Best Buy', 900); // bought again and kept
  s.add('2026-05-04', null, 40, ['TRANSPORTATION'], { name: 'SHELL 0123' });
  s.add('2026-05-19', null, 55, ['TRANSPORTATION'], { name: 'SHELL 0456' });
  const r = s.review();
  assert.deepEqual(
    r.biggest.filter((b) => b.name === 'Best Buy').map((b) => b.date),
    ['2026-03-03'],
  );
  assert.equal(r.top_places.find((p) => p.name === 'Best Buy')?.amount, 900);
  const shell = r.top_places.find((p) => p.name.startsWith('SHELL'));
  assert.equal(shell?.amount, 95);
  assert.equal(shell?.count, 2);
});

test('only months every bank covers are compared, and the bank in the way is named', () => {
  const s = setup();
  s.live('2025-04', '2026-12');
  let r = s.review();
  assert.equal(r.comparison?.from_month, '2026-04');
  assert.equal(r.comparison?.is_whole, false);
  assert.equal(r.comparison?.spent, 9 * 1800);
  assert.ok(r.categories.every((c) => c.previous_spent === null));
  assert.deepEqual(r.short_history, { name: 'Ent', first_date: '2025-04-01' });

  // A card whose history starts in September 2026.
  s.db.exec(`INSERT INTO items (item_id, access_token_enc, institution_name, created_at)
      VALUES ('c', 'x', 'Chase', '2026-12-05 12:00:00');
    INSERT INTO accounts (account_id, item_id, name, type) VALUES ('card', 'c', 'Card', 'credit');`);
  s.add('2026-09-12', 'Target', 60, undefined, { account: 'card' });
  r = s.review();
  assert.equal(r.comparison, null);
  assert.deepEqual(r.short_history, { name: 'Chase', first_date: '2026-09-12' });
  assert.equal(r.totals.leftover_pct_from, '2026-10');
  // The percent isn't the whole year's, so the notification leaves it out.
  assert.doesNotMatch(r.headline, /%/);
});

test('this year counts its finished months, and net worth up to today', () => {
  const s = setup();
  s.live('2026-01', '2026-12');
  s.snapshot('2026-12-02', 1000);
  s.snapshot('2026-12-23', 1500);
  const r = s.review(2026, '2026-12-23');
  assert.equal(r.is_current, true);
  assert.equal(r.months.at(-1)?.month, '2026-11');
  assert.equal(r.totals.income, 44000);
  assert.equal(r.net_worth?.change, 500);
  assert.equal(r.net_worth?.start.date, '2026-12-02');
  // In January nothing is finished yet.
  assert.equal(s.review(2027, '2027-01-02').has_data, false);
});

test('net worth names the accounts added in the year, and those that may have been', () => {
  const s = setup();
  s.live('2026-01', '2026-12');
  s.snapshot('2026-12-02', 1000);
  s.snapshot('2026-12-31', 401000);
  s.snapshot('2027-12-31', 402000);
  s.db
    .exec(`INSERT INTO items (item_id, kind, access_token_enc, institution_name) VALUES ('m', 'manual', '', 'Added by hand');
    INSERT INTO accounts (account_id, item_id, name, type, added_at) VALUES
      ('home', 'm', 'Home', 'other', NULL), ('car', 'm', 'Car', 'other', '2026-12-10 18:00:00'),
      ('boat', 'm', 'Boat', 'other', '2027-02-10 18:00:00');`);
  const r = s.review(2026, '2027-03-01');
  assert.deepEqual(r.net_worth?.accounts_added, [
    { name: 'Car', date: '2026-12-10' },
    { name: 'Home', date: null },
  ]);
  assert.doesNotMatch(r.headline, /Net worth/);
  // Every account without a day was there before 2027.
  assert.deepEqual(s.services.yearReviewService.getYearReview(2027, '2028-01-05').net_worth?.accounts_added, [
    { name: 'Boat', date: '2027-02-10' },
  ]);
});

test('an empty database has no review', () => {
  const s = setup();
  const r = s.review();
  assert.equal(r.has_data, false);
  assert.deepEqual(r.months, []);
  assert.equal(r.comparison, null);
  assert.deepEqual(s.services.yearReviewService.createYearReviewAlert(2026, '2027-01-02'), []);
});

const reviews = (sent: ReportAlert[]) => sent.filter((a) => a.key.startsWith('year:'));

test('the review goes out once, on January 2 after the report hour', async () => {
  const s = setup();
  s.live('2026-01', '2026-12');
  s.sort();
  await s.tick('2027-01-01T17:00:00Z');
  await s.tick('2027-01-02T15:00:00Z'); // 8 AM in Denver
  assert.equal(reviews(s.sent).length, 0);
  await s.tick('2027-01-02T16:30:00Z');
  await s.tick('2027-01-02T17:30:00Z');
  await s.tick('2027-01-03T17:30:00Z');
  const [alert, ...more] = reviews(s.sent);
  assert.equal(more.length, 0);
  assert.equal(alert.title, 'Your 2026 in review');
  assert.equal(alert.url, '#/year?year=2026');
  assert.match(alert.body, /You brought in \$48,000/);
});

test('the review waits a day when December’s report went out late, and stops after January 8', async () => {
  const s = setup();
  s.live('2026-01', '2026-12');
  s.sort();
  // The table stamps the real time; put it on the test's clock.
  s.db.exec(`CREATE TRIGGER stamp AFTER INSERT ON alerts BEGIN
    UPDATE alerts SET created_at = '2027-01-02 17:00:00' WHERE id = NEW.id; END`);
  await s.tick('2027-01-02T17:00:00Z');
  assert.deepEqual(
    s.sent.map((a) => a.key),
    ['report:2026-12'],
  );
  await s.tick('2027-01-03T05:00:00Z'); // still the 2nd in Denver
  assert.equal(reviews(s.sent).length, 0);
  await s.tick('2027-01-03T17:00:00Z');
  assert.equal(reviews(s.sent).length, 1);

  const due = (date: string) => {
    const late = setup();
    late.live('2026-01', '2026-12');
    return late.services.yearReviewService.getDueReviewYear({ date, hour: 12 });
  };
  assert.equal(due('2027-01-08'), 2026);
  assert.equal(due('2027-01-09'), null);
  assert.equal(due('2027-02-02'), null);
});

test('no review without three full months, with the switch off, or while history is loading', () => {
  const at = { date: '2027-01-02', hour: 12 };
  const short = setup();
  short.live('2026-11', '2026-12');
  assert.equal(short.services.yearReviewService.getDueReviewYear(at), null);
  const s = setup();
  s.live('2026-10', '2026-12');
  assert.equal(s.services.yearReviewService.getDueReviewYear(at), 2026);
  s.services.historyLoadService.startHistoryLoad('i');
  assert.equal(s.services.yearReviewService.getDueReviewYear(at), null);
  s.services.historyLoadService.finishHistoryLoad('i');
  s.services.budgetSettingsService.saveBudgetSettings({ reportEnabled: false });
  assert.equal(s.services.yearReviewService.getDueReviewYear(at), null);
});

test('an older monthly report finds that month’s bills and price rises, whatever came later', () => {
  const s = setup();
  s.live('2025-10', '2026-12');
  for (let m = '2025-10'; m <= '2026-12'; m = shiftMonth(m, 1))
    s.add(`${m}-05`, 'Netflix', m >= '2026-04' ? 17.99 : 15.49, ['ENTERTAINMENT']);
  s.sort();
  const report = (month: string) => s.services.monthlyReportService.getMonthlyReport(month, '2027-01-02');
  assert.ok(report('2026-04').notable.some((n) => n.text === 'Netflix went up from $15.49 to $17.99.'));
  assert.ok(!report('2026-05').notable.some((n) => n.kind === 'price'));
  // Only two charges by the end of November: found from today's.
  assert.equal(report('2025-11').totals.bills, 1500 + 300 + 15.49);
});

test('early in a year with long history, no bank is blamed for there being nothing to compare', () => {
  const s = setup();
  s.live('2024-12', '2027-03');
  let r = s.review(2027, '2027-03-31');
  assert.equal(r.months.length, 2);
  assert.equal(r.comparison, null);
  assert.equal(r.short_history, null);
  // Three finished months are enough.
  r = s.review(2027, '2027-04-01');
  assert.equal(r.comparison?.to_month, '2027-03');
  assert.match(r.headline, /That's about what you spent in the same months of 2026\./);
});

test('months with nothing in them the year before are a gap, not a saving', () => {
  const s = setup();
  s.add('2024-12-09', 'Amazon Prime', 139);
  s.live('2025-07', '2026-12', { groceries: 300 });
  const r = s.review();
  assert.equal(r.comparison?.from_month, '2026-07');
  assert.equal(r.comparison?.previous_spent, 6 * 1800);
});

test('a change is listed from 20% and $100, at most three each way, biggest first', () => {
  const s = setup();
  s.live('2025-01', '2026-12', { groceries: 300 });
  const change = (kind: readonly [string, string?], before: number, now: number) => {
    s.add('2025-05-03', `Shop ${kind[1] ?? kind[0]}`, before, kind);
    s.add('2026-05-03', `Shop ${kind[1] ?? kind[0]}`, now, kind);
  };
  change(['TRAVEL'], 1000, 1500);
  change(['MEDICAL'], 200, 350);
  change(['ENTERTAINMENT'], 100, 210);
  change(['GENERAL_MERCHANDISE'], 100, 500);
  change(['TRANSPORTATION'], 100, 190); // 90%, but only $90
  change(['FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT'], 1000, 1150); // $150, but only 15%
  const r = s.review();
  assert.deepEqual(
    r.comparison?.changes.map((c) => c.text),
    [
      '50% more on Travel ($1,500 vs $1,000)',
      '400% more on Shopping ($500 vs $100)',
      '75% more on Health ($350 vs $200)',
    ],
  );
  assert.match(r.headline, /You spent \$1,400 more than in 2025\./);
});

test('a big purchase from a shop that later bills you monthly is still a purchase', () => {
  const s = setup();
  s.live('2026-01', '2026-12');
  s.add('2026-03-14', 'Apple', 999);
  for (let m = '2026-06'; m <= '2026-12'; m = shiftMonth(m, 1)) s.add(`${m}-20`, 'Apple', 9.99);
  const r = s.review();
  assert.equal(r.biggest[0].name, 'Apple');
  assert.equal(r.biggest[0].amount, 999);
  assert.equal(r.top_places.find((p) => p.name === 'Apple')?.amount, 999);
  assert.equal(r.totals.bills, 12 * 1800 + 69.93);
});

test("a bill's charges stay bills when its price drops, and a power bill's whatever the season", () => {
  const s = setup();
  s.live('2025-01', '2026-12');
  for (let m = '2026-01'; m <= '2026-12'; m = shiftMonth(m, 1)) s.add(`${m}-12`, 'Comcast', m < '2026-03' ? 180 : 110);
  const power = [170, 150, 120, 80, 60, 55, 75, 90, 90, 85, 95, 110];
  const months = Array.from({ length: 24 }, (_, i) => shiftMonth('2025-01', i));
  months.forEach((m, i) => s.add(`${m}-06`, 'Xcel Energy', power[i % 12] + (i % 5), ['RENT_AND_UTILITIES']));
  const r = s.review();
  assert.equal(r.totals.everyday, 0);
  assert.deepEqual(r.biggest, []);
  // The monthly reports too, read long after.
  const january = s.services.monthlyReportService.getMonthlyReport('2026-01', '2027-01-02');
  assert.equal(january.totals.everyday, 0);
});

test('a power bill that came down is still a bill in the months before', () => {
  const s = setup();
  [150, 140, 95, 85].forEach((amount, i) => s.add(`2026-0${i + 1}-06`, 'Xcel Energy', amount, ['RENT_AND_UTILITIES']));
  s.sort();
  const report = (month: string) => s.services.monthlyReportService.getMonthlyReport(month, '2026-04-20');
  assert.equal(report('2026-01').totals.bills, 150);
  assert.equal(report('2026-02').totals.bills, 140);
});

test("months after this year's history stops are not a saving", () => {
  const s = setup();
  s.live('2025-01', '2026-09');
  const r = s.review();
  assert.equal(r.comparison?.to_month, '2026-09');
  assert.equal(r.comparison?.is_whole, false);
  assert.equal(r.comparison?.spent, r.comparison?.previous_spent);
  assert.deepEqual(r.comparison?.changes, []);
});

test('a one-off from a shop that already bills you is a purchase, not a new price', () => {
  const s = setup();
  s.live('2025-01', '2026-12');
  for (let m = '2025-01'; m <= '2026-12'; m = shiftMonth(m, 1)) {
    s.add(`${m}-06`, 'Apple', 10);
    s.add(`${m}-07`, 'Verizon', 65, ['RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_TELEPHONE']);
  }
  s.add('2026-05-20', 'Apple', 999);
  s.add('2026-03-25', 'Verizon', 899, ['RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_TELEPHONE']);
  const r = s.review();
  assert.equal(r.totals.everyday, 999 + 899);
  assert.deepEqual(
    r.biggest.map((b) => b.amount),
    [999, 899],
  );
  const may = s.services.monthlyReportService.getMonthlyReport('2026-05', '2027-01-02');
  assert.equal(may.totals.everyday, 999);
  assert.ok(!may.notable.some((n) => n.kind === 'price'));
});

test('the charge after a jump tells a one-off from a new price', () => {
  const s = setup();
  s.live('2025-01', '2026-12');
  for (let m = '2025-01'; m <= '2026-12'; m = shiftMonth(m, 1)) {
    s.add(`${m}-06`, 'Comcast', 60);
    s.add(`${m}-07`, 'Hulu', m < '2026-07' ? 1.99 : 9.99);
    s.add(`${m}-09`, 'Xcel Energy', m < '2026-04' ? 45 : 145 + (Number(m.slice(5)) % 4), ['RENT_AND_UTILITIES']);
  }
  s.add('2026-05-20', 'Comcast', 170); // a router
  const r = s.review();
  assert.equal(r.totals.everyday, 170);
  const report = (month: string) => s.services.monthlyReportService.getMonthlyReport(month, '2027-01-02');
  assert.ok(!report('2026-05').notable.some((n) => n.kind === 'price'));
  assert.ok(report('2026-07').notable.some((n) => n.text === 'Hulu went up from $1.99 to $9.99.'));
});

test('a bill you cancelled is still a bill in its first months', () => {
  const s = setup();
  s.live('2025-10', '2026-08');
  for (let m = '2026-01'; m <= '2026-05'; m = shiftMonth(m, 1)) s.add(`${m}-14`, 'Gym', 50);
  s.sort();
  for (const month of ['2026-01', '2026-02', '2026-05'])
    assert.equal(s.services.monthlyReportService.getMonthlyReport(month, '2026-09-10').totals.everyday, 0);
});

test('one refund cancels one purchase before it, and a split purchase shows whole', () => {
  const s = setup();
  s.live('2026-01', '2026-12');
  s.add('2026-02-01', 'Best Buy', -800); // for something bought last year
  s.add('2026-04-03', 'Best Buy', 800);
  s.add('2026-05-03', 'Lowes', 700);
  s.add('2026-05-04', 'Lowes', 700);
  s.add('2026-05-20', 'Lowes', -700);
  const id = s.add('2026-06-06', 'Costco', 600);
  s.sort();
  const category = (name: string) => s.stores.categories.getCategoryByName(name)?.id;
  s.services.splitService.saveSplits(id, [
    { category_id: category('Groceries'), amount: 350 },
    { category_id: category('Shopping'), amount: 250 },
  ]);
  const r = s.review();
  assert.deepEqual(
    r.biggest.map((b) => [b.name, b.amount]),
    [
      ['Best Buy', 800],
      ['Lowes', 700],
      ['Costco', 600],
    ],
  );
});

test('the headline says when you spent more than you earned, and since when net worth is known', () => {
  const s = setup();
  s.live('2026-01', '2026-12', { pay: 1000 });
  s.snapshot('2026-12-02', 1500);
  s.snapshot('2026-12-31', 1000);
  s.snapshot('2027-01-02', 9000); // after the year
  assert.equal(
    s.review().headline,
    'You brought in $12,000 and spent $21,600, $9,600 more than you earned. Net worth fell $500 since Dec 2.',
  );
});
