// Which transactions came again under new ids after an account got new ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchMovedTransactions } from '../../src/domains/accounts/simplefin-helpers.ts';

// 'day amount name', all in December 2026.
const list = (prefix: string, rows: string[]) =>
  rows.map((row, i) => {
    const [day, amount, ...name] = row.split(' ');
    return { transaction_id: `${prefix}${i}`, date: `2026-12-${day}`, amount: Number(amount), name: name.join(' ') };
  });
/** The matches as 'arrived=here', by place in each list. */
const match = (arrived: string[], here: string[], matchedBefore = 0, byDayOnly = 0) =>
  matchMovedTransactions(
    list('', arrived),
    list('', here).map((h, i) => ({ ...h, new_id: i < matchedBefore ? `n${i}` : null, by_day_only: byDayOnly })),
  )
    .map((m) => `${m.new_id}=${m.transaction_id}`)
    .sort();

const FARES = ['18', '19', '20', '21', '22'].map((day) => `${day} 2.75 MTA`);

test('the same day, amount and description match, each once', () => {
  assert.deepEqual(match(['10 5 COFFEE', '10 5 COFFEE'], ['10 5 COFFEE']), ['0=0']);
  assert.deepEqual(match(['10 5 TEA', '10 5 COFFEE'], ['10 5 COFFEE', '10 5 TEA']), ['0=1', '1=0']);
});

test('a daily fare after the last one here is new, also when the older ones come with it', () => {
  assert.deepEqual(match(['23 2.75 MTA'], FARES), []);
  assert.deepEqual(match([...FARES.slice(1), '23 2.75 MTA'], FARES), ['0=1', '1=2', '2=3', '3=4']);
});

test('one whose day the bank corrected matches', () => {
  assert.deepEqual(match(['10 5 COFFEE', '12 80 RENT'], ['10 5 COFFEE', '11 80 RENT']), ['0=0', '1=1']);
});

test('all of them a day later match in order, also ones that repeat', () => {
  const later = ['11 80 RENT', '12 5 COFFEE', '19 2.75 MTA', '20 2.75 MTA', '21 2.75 MTA'];
  const here = ['10 80 RENT', '11 5 COFFEE', '18 2.75 MTA', '19 2.75 MTA', '20 2.75 MTA'];
  assert.deepEqual(match(later, here), ['0=0', '1=1', '2=2', '3=3', '4=4']);
});

test('another merchant on the same day for the same amount is another transaction', () => {
  assert.deepEqual(match(['10 20 TARGET', '11 5 COFFEE'], ['10 20 SHELL', '11 5 COFFEE']), ['1=1']);
  assert.deepEqual(match(['11 20 TARGET'], ['10 5 COFFEE', '11 20 SHELL'], 1), []);
});

test('when the bank writes every description another way, the day and amount do', () => {
  assert.deepEqual(match(['10 20 Card buy 1', '11 5 Card buy 2'], ['10 20 SHELL', '11 5 COFFEE']), ['0=0', '1=1']);
});

test('and it still does for older ones that come later, but not once descriptions match', () => {
  const here = ['10 20 SHELL', '11 5 COFFEE', '12 8 LUNCH'];
  assert.deepEqual(match(['12 8 Card buy 3'], here, 2, 1), ['0=2']);
  assert.deepEqual(match(['12 8 Card buy 3'], here, 2, 0), []);
});

test('a corrected day on the first one to come matches, but not a fare that repeats', () => {
  assert.deepEqual(match(['12 80 RENT', '13 5 COFFEE'], ['11 80 RENT', '13 5 COFFEE']), ['0=0', '1=1']);
});

test('two corrected days do not move the fares that are on the right day', () => {
  const here = ['17 80 RENT', '18 5 COFFEE', ...FARES];
  const arrived = ['18 80 RENT', '19 5 COFFEE', ...FARES];
  assert.deepEqual(match(arrived, here), ['0=0', '1=1', '2=2', '3=3', '4=4', '5=5', '6=6']);
});
