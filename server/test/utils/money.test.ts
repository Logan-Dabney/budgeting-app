import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAmountSearch,
  parseMoney,
  formatMoneyAbs,
  formatMoneyWhole,
  formatMoneyWholeAbs,
  fromCents,
  roundToStep,
  roundUpToStep,
  sumMoney,
  toCents,
} from '../../src/utils/money.ts';

test('toCents and fromCents: dollars to whole cents and back', () => {
  assert.equal(toCents(12.34), 1234);
  assert.equal(toCents(-12.34), -1234);
  assert.equal(toCents(0), 0);
  assert.equal(toCents(0.1 + 0.2), 30);
  assert.equal(toCents(1.005), 100); // 1.005 is 100.49999... cents as a float
  assert.equal(toCents(0.125), 13);
  assert.equal(toCents(-0.125), -12); // Math.round rounds .5 up, toward +infinity
  assert.equal(fromCents(1234), 12.34);
  assert.equal(fromCents(-5), -0.05);
  assert.equal(fromCents(toCents(19.99) + toCents(0.01)), 20);
});

test('sumMoney: adds one amount per row, nulls as 0, rounded to cents', () => {
  assert.equal(
    sumMoney([{ amount: 0.1 }, { amount: 0.2 }], (r) => r.amount),
    0.3,
  );
  assert.equal(
    sumMoney([{ amount: 10 }, { amount: null }, { amount: -2.5 }], (r) => r.amount),
    7.5,
  );
  assert.equal(
    sumMoney([], () => 1),
    0,
  );
  assert.equal(
    sumMoney([{ a: 1.005 }, { a: 1.005 }], (r) => r.a),
    2.01,
  );
});

test('formatMoneyAbs: cents always shown, sign dropped, thousands separated', () => {
  assert.equal(formatMoneyAbs(1234.5), '$1,234.50');
  assert.equal(formatMoneyAbs(-1234.5), '$1,234.50');
  assert.equal(formatMoneyAbs(0), '$0.00');
  assert.equal(formatMoneyAbs(0.005), '$0.01');
  assert.equal(formatMoneyAbs(1000000), '$1,000,000.00');
});

test('formatMoneyWholeAbs: whole dollars, sign dropped before rounding', () => {
  assert.equal(formatMoneyWholeAbs(1234.5), '$1,235');
  assert.equal(formatMoneyWholeAbs(-1234.5), '$1,235');
  assert.equal(formatMoneyWholeAbs(-2.5), '$3');
  assert.equal(formatMoneyWholeAbs(0.4), '$0');
  assert.equal(formatMoneyWholeAbs(0), '$0');
});

test('formatMoneyWhole: whole dollars, sign kept, so -2.5 rounds to -2', () => {
  assert.equal(formatMoneyWhole(1234.5), '$1,235');
  assert.equal(formatMoneyWhole(-1234.4), '$-1,234');
  assert.equal(formatMoneyWhole(-2.5), '$-2');
  assert.equal(formatMoneyWhole(-0.4), '$-0'); // Math.round(-0.4) is -0, which en-US writes as -0
  assert.equal(formatMoneyWhole(0), '$0');
});

test('roundToStep and roundUpToStep: to the nearest step, and up to the next one', () => {
  assert.equal(roundToStep(637, 10), 640);
  assert.equal(roundToStep(-634, 10), -630);
  assert.equal(roundUpToStep(211.4, 5), 215);
  assert.equal(roundUpToStep(210, 5), 210);
  // Rounded to cents first, so floating-point dust doesn't push a whole step up.
  assert.equal(roundUpToStep(70.000000001, 5), 70);
});

test('parseMoney keeps the sign and reads the ways banks write amounts', () => {
  assert.equal(parseMoney('12.50'), 12.5);
  assert.equal(parseMoney('-$1,234.56'), -1234.56);
  assert.equal(parseMoney('$1,234'), 1234);
  assert.equal(parseMoney('(12.00)'), -12);
  assert.equal(parseMoney('12.00-'), -12);
  assert.equal(parseMoney('+3'), 3);
  assert.equal(parseMoney('-4,50'), -4.5);
  assert.equal(parseMoney(' 0.00 '), 0);
  assert.equal(parseMoney('-0'), 0);
  assert.equal(parseMoney(''), null);
  assert.equal(parseMoney('abc'), null);
  assert.equal(parseMoney('1.2.3'), null);
});

test('parseAmountSearch reads whole dollars, tens of cents and cents', () => {
  assert.deepEqual(parseAmountSearch('84'), { from: 8400, to: 8499 });
  assert.deepEqual(parseAmountSearch('$84.1'), { from: 8410, to: 8419 });
  assert.deepEqual(parseAmountSearch(' 1,234.50 '), { from: 123450, to: 123450 });
  assert.deepEqual(parseAmountSearch('+600.'), { from: 60000, to: 60099 });
  for (const text of ['', 'amazon', '7-eleven', '1.234', '12,34', '$']) assert.equal(parseAmountSearch(text), null);
});
