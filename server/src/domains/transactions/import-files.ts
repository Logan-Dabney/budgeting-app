// Reading bank files for ImportService (./import-service.ts): OFX and QFX statements, and CSV
// files with a column map that says which column holds what.
import { parseCsv } from '../../utils/csv.ts';
import { parseDateInOrder, isDate } from '../../utils/dates.ts';
import { parseMoney, round2 } from '../../utils/money.ts';
import { withoutNegativeZero } from '../../utils/numbers.ts';
import { MAX_IMPORT_ROWS } from '../../config/constants.ts';
import { badRequest } from '../../utils/http-errors.ts';
import type { ImportColumnMap, ImportDateOrder } from '../../../../shared/types/imports.ts';
import type { CsvTable, ParsedImportRow } from './types/import.ts';

// Longer names are cut: a bank's description can run on with reference numbers.
const MAX_NAME_LENGTH = 200;
const NO_NAME = 'Imported transaction';

// Spaces tidied, and the quote a spreadsheet export puts before =, +, - or @ taken off.
export function cleanName(text: string | undefined): string {
  const name = (text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^'(?=[=+\-@])/, '');
  return name.slice(0, MAX_NAME_LENGTH) || NO_NAME;
}

// ---- OFX and QFX ---------------------------------------------------------------------

/** OFX (and QFX, Quicken's name for it): an <OFX> block, in SGML (version 1) or XML (version 2). */
export const looksLikeOfx = (text: string): boolean => /<OFX>/i.test(text);

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decodeEntities = (s: string): string =>
  s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[e.toLowerCase()] ?? whole;
  });

// A tag's value: OFX 1 leaves tags unclosed (<NAME>Coffee), OFX 2 closes them; either way the
// value runs to the next tag or the end of the line.
function ofxField(block: string, tag: string): string {
  const m = new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i').exec(block);
  return m ? decodeEntities(m[1]).trim() : '';
}

/**
 * Every statement transaction (<STMTTRN>) in an OFX or QFX file. OFX writes money out as a
 * negative TRNAMT, so the sign is turned round to ours. 400 when the file holds more than
 * one account, since they would all land in the one being imported into.
 */
export function parseOfx(text: string): ParsedImportRow[] {
  const accounts = new Set([...text.matchAll(/<ACCTID>([^<\r\n]+)/gi)].map((m) => m[1].trim()));
  if (accounts.size > 1) {
    throw badRequest(`This file holds ${accounts.size} accounts. Download one account at a time from your bank.`);
  }
  // Counted before reading them, so an oversized file is refused at once.
  const count = text.match(/<STMTTRN>/gi)?.length ?? 0;
  if (count > MAX_IMPORT_ROWS) {
    throw badRequest(`That file has over ${MAX_IMPORT_ROWS.toLocaleString('en-US')} rows. Import a shorter range.`);
  }
  const rows: ParsedImportRow[] = [];
  const blocks = text.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>|$)/gi);
  // The line each block starts on, counted on from the last block's.
  let line = 1,
    at = 0;
  for (const m of blocks) {
    for (let i = at; i < m.index; i++) if (text.charCodeAt(i) === 10) line++;
    at = m.index;
    const block = m[1];
    const posted = /^(\d{4})(\d{2})(\d{2})/.exec(ofxField(block, 'DTPOSTED'));
    const date = posted ? `${posted[1]}-${posted[2]}-${posted[3]}` : null;
    const amount = parseMoney(ofxField(block, 'TRNAMT'));
    rows.push({
      line,
      date: date && isDate(date) ? date : null,
      name: cleanName(ofxField(block, 'NAME') || ofxField(block, 'MEMO')),
      amount: amount === null ? null : withoutNegativeZero(-amount),
      bankId: ofxField(block, 'FITID') || null,
    });
  }
  return rows;
}

// ---- CSV -------------------------------------------------------------------------------

/**
 * The header and the rows after it. Some banks put a few lines about the account above the
 * header, so the header is the first row as wide as most rows are. Null for a file with no rows.
 */
export function readCsvTable(text: string): CsvTable | null {
  const all = parseCsv(text);
  if (!all.length) return null;
  const widths = new Map<number, number>();
  for (const r of all) widths.set(r.length, (widths.get(r.length) ?? 0) + 1);
  const width = [...widths].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
  const at = all.findIndex((r) => r.length === width);
  return {
    headers: all[at].map((h) => h.trim()),
    rows: all.slice(at + 1).map((cells, i) => ({ line: at + i + 2, cells })),
  };
}

/** Which order the dates in these cells are written in: day first only when one can't be a month. */
export function guessDateOrder(cells: string[]): ImportDateOrder {
  const parts = cells.map((c) => /^\s*(\d{1,4})[/.-](\d{1,2})[/.-]\d{1,4}/.exec(c)).filter((m) => m !== null);
  if (parts.some((m) => m[1].length === 4)) return 'ymd';
  return parts.some((m) => Number(m[1]) > 12) ? 'dmy' : 'mdy';
}

/**
 * A first guess at which column holds what, from the header's words and the values. Money
 * out is whichever sign most amounts have, since most rows in a bank file are spending.
 */
export function guessColumnMap(table: CsvTable): ImportColumnMap {
  const { headers, rows } = table;
  const find = (pattern: RegExp, taken: number[] = []) =>
    headers.findIndex((h, i) => pattern.test(h) && !taken.includes(i));
  const column = (i: number) => rows.map((r) => r.cells[i] ?? '');
  // The day it posted, when the file has both, since that's the day a bank sync uses.
  const postedAt = find(/post/i);
  const datePicked = postedAt >= 0 ? postedAt : find(/date/i);
  const date = datePicked >= 0 ? datePicked : 0;
  const descPicked = find(/desc|payee|merchant|name|memo|details|narrative|transaction$/i, [date]);
  const description = descPicked >= 0 ? descPicked : headers.findIndex((_, i) => i !== date);
  const debit = find(/debit|withdraw|money out|paid out|outflow/i, [date, description]);
  const credit = find(/credit|deposit|money in|paid in|inflow/i, [date, description, debit]);
  let amount = find(/amount|amt/i, [date, description, debit, credit]);
  const twoColumns = debit >= 0 && credit >= 0;
  if (amount < 0 && !twoColumns) {
    // No header that says so: the last column of numbers.
    for (let i = headers.length - 1; i >= 0 && amount < 0; i--) {
      if (i !== date && i !== description && column(i).some((c) => parseMoney(c) !== null)) amount = i;
    }
  }
  const useAmount = amount >= 0 && !twoColumns;
  const amounts = useAmount ? column(amount).map(parseMoney) : [];
  const negatives = amounts.filter((n) => n !== null && n < 0).length;
  const positives = amounts.filter((n) => n !== null && n > 0).length;
  return {
    date,
    description: Math.max(description, 0),
    amount: useAmount ? amount : null,
    debit: useAmount ? null : debit,
    credit: useAmount ? null : credit,
    dateOrder: guessDateOrder(column(date)),
    moneyOut: positives > negatives ? 'positive' : 'negative',
  };
}

// How files write "nothing in this column": left empty, a dash, a bare currency sign or N/A.
const NO_AMOUNT = /^[\s\p{Pd}\p{Sc}]*(n\/?a)?\s*$/iu;

/**
 * Money out less money in, from a row with a column for each. Null when both are blank, or when one
 * holds something that can't be read: taking that as 0 would save a wrong amount.
 */
export function netOfTwoColumns(
  outCell: string,
  inCell: string,
  parse: (text: string) => number | null,
): number | null {
  const filled = [outCell, inCell].map((c) => !NO_AMOUNT.test(c));
  if (!filled[0] && !filled[1]) return null;
  const [out, inn] = [outCell, inCell].map((c, i) => (filled[i] ? parse(c) : 0));
  return out === null || inn === null ? null : round2(Math.abs(out) - Math.abs(inn));
}

/** The table's rows read with the column map, the amounts turned to our sign (money out positive). */
export function readCsvRows(table: CsvTable, map: ImportColumnMap): ParsedImportRow[] {
  return table.rows.map(({ line, cells }) => {
    const cell = (i: number | null) => (i === null ? '' : (cells[i] ?? ''));
    let amount: number | null;
    if (map.amount !== null) {
      const v = parseMoney(cell(map.amount));
      amount = v === null ? null : map.moneyOut === 'negative' ? -v : v;
    } else {
      // Two columns: money out in one, money in in the other, whatever sign each is written with.
      amount = netOfTwoColumns(cell(map.debit), cell(map.credit), parseMoney);
    }
    return {
      line,
      date: parseDateInOrder(cell(map.date), map.dateOrder),
      name: cleanName(cell(map.description)),
      amount: amount === null ? null : withoutNegativeZero(amount),
      bankId: null,
    };
  });
}
