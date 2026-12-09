import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatCsv, formatCsvCell, parseCsv } from '../../src/utils/csv.ts';

test('formatCsvCell: quotes, formula guard, empty cells', () => {
  assert.equal(formatCsvCell(null), '');
  assert.equal(formatCsvCell(-12.5), '-12.5');
  assert.equal(formatCsvCell('a,b'), '"a,b"');
  assert.equal(formatCsvCell('say "hi"'), '"say ""hi"""');
  assert.equal(formatCsvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(formatCsvCell('-5 refund'), '-5 refund');
  assert.equal(formatCsvCell('@home'), "'@home");
});

test('formatCsv: CRLF between rows and at the end', () => {
  assert.equal(
    formatCsv([
      ['a', 1],
      [null, 'x'],
    ]),
    'a,1\r\n,x\r\n',
  );
});

test('parseCsv: quotes, CRLF, blank lines, a byte order mark and the separator', () => {
  assert.deepEqual(parseCsv('﻿Date,Description,Amount\r\n1/2/2026,"Coffee, large",-4.50\r\n\r\n'), [
    ['Date', 'Description', 'Amount'],
    ['1/2/2026', 'Coffee, large', '-4.50'],
  ]);
  assert.deepEqual(parseCsv('a,"say ""hi""\nthere"\nb,c'), [
    ['a', 'say "hi"\nthere'],
    ['b', 'c'],
  ]);
  assert.deepEqual(parseCsv('Datum;Betrag\n02.01.2026;-4,50'), [
    ['Datum', 'Betrag'],
    ['02.01.2026', '-4,50'],
  ]);
  assert.deepEqual(parseCsv('a\tb\n1\t2'), [
    ['a', 'b'],
    ['1', '2'],
  ]);
  assert.deepEqual(parseCsv(''), []);
});

test('parseCsv reads back what formatCsv writes', () => {
  const rows = [
    ['Name', 'Amount'],
    ['Joe\'s "Diner", Denver', '12.5'],
  ];
  assert.deepEqual(parseCsv(formatCsv(rows)), rows);
});
