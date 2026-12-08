import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatCsv, formatCsvCell } from '../../src/utils/csv.ts';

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
