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
const match = (arrived: string[], here: string[], matchedBefore = 0) =>
  matchMovedTransactions(
    list('', arrived),
    list('', here).map((h, i) => ({ ...h, new_id: i < matchedBefore ? `n${i}` : null })),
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
