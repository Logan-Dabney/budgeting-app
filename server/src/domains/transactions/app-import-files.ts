// Reading other budgeting apps' exports for AppImportService (./app-import-service.ts): YNAB's
// Register file, Mint's transactions.csv and Actual's CSV export. Each app is known by its column
// names.
import { readCsvTable, guessDateOrder, cleanName, netOfTwoColumns } from './import-files.ts';
import { parseDateInOrder } from '../../utils/dates.ts';
import { parseMoney, toCents, fromCents } from '../../utils/money.ts';
import { withoutNegativeZero } from '../../utils/numbers.ts';
import { wordKey } from '../../utils/values.ts';
import { MAX_APP_IMPORT_ROWS, MAX_SPLIT_PARTS, MAX_TRANSACTION_NOTE_LENGTH } from '../../config/constants.ts';
import { badRequest } from '../../utils/http-errors.ts';
import type { ImportApp, ImportDateOrder } from '../../../../shared/types/imports.ts';
import type { AppExport, ExportCategory, ExportPart, ExportRow } from './types/app-import.ts';

/** The key of "money moved between accounts". No category's own key starts with a colon and a space. */
export const TRANSFER_KEY = ': transfer';

// The columns each app's file has, whatever else it has.
const APP_COLUMNS: Record<ImportApp, string[]> = {
  ynab: ['account', 'date', 'payee', 'category group', 'category', 'memo', 'outflow', 'inflow'],
  mint: ['date', 'description', 'amount', 'transaction type', 'category', 'account name'],
  actual: ['account', 'date', 'payee', 'notes', 'category_group', 'category', 'amount', 'split_amount'],
};
// YNAB's zip holds this one too, its Plan file: budgets by month, with no transactions.
const YNAB_PLAN_COLUMNS = ['month', 'category group', 'category', 'activity', 'available'];

const MAX_CATEGORY_NAME_LENGTH = 100;
// Ways of matching up a day's split parts to try before giving up on them.
const MAX_SPLIT_TRIES = 5000;

// A row of the file: its line, and its cells by column name.
type AppRow = { line: number; cell: (column: string) => string };
// A row before splits are put together.
type RawRow = Omit<ExportRow, 'parts' | 'skip'>;

// Spaces tidied, and the quote put before =, +, - or @ for spreadsheets taken off. '' for a blank.
const cleanCell = (text: string): string =>
  text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^'(?=[=+\-@])/, '');

const cleanNote = (text: string): string | null => cleanCell(text).slice(0, MAX_TRANSACTION_NOTE_LENGTH).trim() || null;

/**
 * An amount with its currency written on it, on either side: '$84.23', 'C$210.45', '1.234,50 kr'. Null
 * for one that could mean two amounts: 30.000 is thirty thousand in some currencies and 30 in others.
 */
export function parseCurrencyAmount(text: string): number | null {
  // Only at the ends, so a letter among the digits (1O.00) isn't taken for a currency. After the
  // number, letters need a space before them, or to follow two decimals ('84,23kr').
  let bare = text
    .trim()
    .replace(/([.,]\d{2})(\p{L}{2,}\.?)([-)]?)$/u, '$1 $2$3')
    .replace(/^([-+(]?)\s*(\p{L}+\.?|\p{Sc}|\s)+/u, '$1')
    .replace(/(\s+\p{L}+\.?|\p{Sc}|\s)+([-)]?)$/u, '$2');
  if (/^\D*\d{1,3}\.\d{3}\D*$/.test(bare)) return null;
  // Points for thousands and a comma for cents.
  if (/^\D*\d{1,3}(\.\d{3})+,\d{1,2}\D*$/.test(bare)) bare = bare.replaceAll('.', '');
  return parseMoney(bare);
}

/** Which app wrote a file with these columns; null for none this knows. */
function detectApp(headers: string[]): ImportApp | null {
  const has = (columns: string[]) => columns.every((c) => headers.includes(c));
  if (has(YNAB_PLAN_COLUMNS)) {
    throw badRequest(
      "That is YNAB's Plan file. Choose the other file in the download, the one with Register in its name",
    );
  }
  return (Object.keys(APP_COLUMNS) as ImportApp[]).find((app) => has(APP_COLUMNS[app])) ?? null;
}

// Collects the file's categories, and gives each row the key of its own.
class CategoryKeys {
  readonly categories = new Map<string, ExportCategory>();

  getKey(groupCell: string | null, nameCell: string): string | null {
    const name = cleanCell(nameCell).slice(0, MAX_CATEGORY_NAME_LENGTH).trim();
    if (!name || wordKey(name) === 'uncategorized') return null;
    const group = groupCell === null ? null : cleanCell(groupCell).slice(0, MAX_CATEGORY_NAME_LENGTH).trim() || null;
    const key = group === null ? name : `${group}: ${name}`;
    this.categories.set(key, { key, name, group, transfer: false });
    return key;
  }

  getTransferKey(): string {
    this.categories.set(TRANSFER_KEY, {
      key: TRANSFER_KEY,
      name: 'Transfers between accounts',
      group: null,
      transfer: true,
    });
    return TRANSFER_KEY;
  }
}

const single = (row: RawRow, skip = false): ExportRow => ({ ...row, parts: null, skip: skip || row.amount === 0 });

// A split that can't be put together: one row, listed as unreadable.
const unreadableSplit = (row: RawRow): ExportRow => ({ ...row, amount: null, parts: null, skip: false });

// One transaction from a split's parts. $0 parts are dropped, and with one part left it is no split.
function joinSplit(whole: RawRow, parts: RawRow[]): ExportRow {
  if (parts.some((p) => p.amount === null)) return unreadableSplit(whole);
  const total = parts.reduce((sum, p) => sum + toCents(p.amount!), 0);
  if (whole.amount !== null && toCents(whole.amount) !== total) return unreadableSplit(whole);
  const kept: ExportPart[] = parts
    .filter((p) => p.amount !== 0)
    .map((p) => ({ categoryKey: p.categoryKey, amount: p.amount!, note: p.note }));
  if (kept.length > MAX_SPLIT_PARTS) return unreadableSplit(whole);
  const row = { ...whole, amount: withoutNegativeZero(fromCents(total)) };
  if (kept.length > 1) return { ...row, parts: kept, skip: false };
  return single({
    ...row,
    categoryKey: kept[0]?.categoryKey ?? whole.categoryKey,
    note: whole.note ?? kept[0]?.note ?? null,
  });
}

// ---- YNAB ------------------------------------------------------------------------------

const YNAB_TRANSFER = /^Transfer\s*:/i;
const YNAB_NOT_REAL = /^(starting balance|(manual|reconciliation) balance adjustment)$/i;

// A split is one row per part, one after the other, marked in the memo: "Split (1/2) milk". There is
// no row with the total, so every part has to be there.
function readYnabRows(rows: AppRow[], order: ImportDateOrder, keys: CategoryKeys): ExportRow[] {
  const out: ExportRow[] = [];
  let open: { of: number; parts: RawRow[] } | null = null;
  const close = () => {
    if (!open) return;
    const { of, parts } = open;
    open = null;
    // A part that moved money to another account has that account as its payee.
    const named = parts.find((p) => !YNAB_TRANSFER.test(p.name)) ?? parts[0];
    const whole: RawRow = { ...parts[0], name: named.name, amount: null, note: null, categoryKey: null };
    out.push(parts.length === of ? joinSplit(whole, parts) : unreadableSplit(whole));
  };
  for (const { line, cell } of rows) {
    const payee = cleanCell(cell('payee'));
    const split = /^\s*Split \((\d+)\/(\d+)\)\s*/i.exec(cell('memo'));
    const row: RawRow = {
      line,
      account: cleanCell(cell('account')),
      date: parseDateInOrder(cell('date'), order),
      name: cleanName(payee),
      amount: netOfTwoColumns(cell('outflow'), cell('inflow'), parseCurrencyAmount),
      note: cleanNote(split ? cell('memo').slice(split[0].length) : cell('memo')),
      // A payment to an account outside the budget keeps the category it was given.
      categoryKey:
        keys.getKey(cell('category group'), cell('category')) ??
        (YNAB_TRANSFER.test(payee) ? keys.getTransferKey() : null),
    };
    if (!split) {
      close();
      out.push(single(row, YNAB_NOT_REAL.test(payee)));
      continue;
    }
    const [n, of] = [Number(split[1]), Number(split[2])];
    const first: RawRow | undefined = open?.parts[0];
    const next =
      open !== null &&
      open.of === of &&
      n === open.parts.length + 1 &&
      first?.account === row.account &&
      first.date === row.date;
    if (!next) {
      close();
      open = { of, parts: [] };
      // Not the first part: the ones before it are missing, so it never adds up to `of`.
      if (n !== 1) open.of = Infinity;
    }
    open!.parts.push(row);
    if (open!.parts.length === of) close();
  }
  close();
  return out;
}

// ---- Mint ------------------------------------------------------------------------------

// Amounts have no sign; "Transaction Type" says which way the money went. A split is separate rows
// with nothing to tell them by, so they stay separate transactions.
function readMintRows(rows: AppRow[], order: ImportDateOrder, keys: CategoryKeys): ExportRow[] {
  return rows.map(({ line, cell }) => {
    const type = cell('transaction type').trim().toLowerCase();
    const size = parseCurrencyAmount(cell('amount'));
    const amount = size === null || (type !== 'debit' && type !== 'credit') ? null : type === 'debit' ? size : -size;
    return single({
      line,
      account: cleanCell(cell('account name')),
      date: parseDateInOrder(cell('date'), order),
      name: cleanName(cell('description')),
      amount: amount === null ? null : withoutNegativeZero(amount),
      note: cleanNote(cell('notes')),
      categoryKey: keys.getKey(null, cell('category')),
    });
  });
}

// ---- Actual ----------------------------------------------------------------------------

// The one way to take part 1 to n from `parts` that adds up to `total`; null for none, or for more
// than one (two that would save the same thing are one).
function findSplitParts(total: number, of: number, parts: { n: number; row: RawRow }[]): RawRow[] | null {
  const byNumber = Array.from({ length: of }, (_, i) => parts.filter((p) => p.n === i + 1).map((p) => p.row));
  const contents = (rows: RawRow[]) => JSON.stringify(rows.map((r) => [r.categoryKey, r.amount, r.note]));
  const sameParts = (a: RawRow[], b: RawRow[]) => contents(a) === contents(b);
  const found: RawRow[][] = [];
  let tries = 0;
  const pick = (i: number, picked: RawRow[], sum: number): void => {
    if (found.length > 1 || ++tries > MAX_SPLIT_TRIES) return;
    if (i === of) {
      if (sum === total && !found.some((f) => sameParts(f, picked))) found.push(picked);
      return;
    }
    for (const row of byNumber[i]) pick(i + 1, [...picked, row], sum + toCents(row.amount ?? 0));
  };
  pick(0, [], 0);
  return found.length === 1 && tries <= MAX_SPLIT_TRIES ? found[0] : null;
}

// A split is a row with the total in Split_Amount, noted "(SPLIT INTO 2)", and one per part, noted
// "(SPLIT 1 OF 2)". The parts come after the day's other rows, not always next to their total, so
// they are matched by account, day, number and amount.
function readActualRows(rows: AppRow[], keys: CategoryKeys, isAccountName: (name: string) => boolean): ExportRow[] {
  const accounts = new Set(rows.map((r) => wordKey(r.cell('account'))));
  const out: ExportRow[] = [];
  const totals: { of: number; row: RawRow }[] = [];
  const parts = new Map<string, { n: number; row: RawRow }[]>();
  const placeOf = (row: RawRow, of: number) => JSON.stringify([row.account, row.date, of]);
  for (const { line, cell } of rows) {
    const payee = cleanCell(cell('payee'));
    const notes = cleanCell(cell('notes'));
    const total = /^\(SPLIT INTO (\d+)\)\s*/.exec(notes);
    const part = /^\(SPLIT (\d+) OF (\d+)\)\s*/.exec(notes);
    const amount = parseMoney(cell(total ? 'split_amount' : 'amount'));
    // Money moved between accounts names the other account as the payee.
    const transfer = payee !== '' && (accounts.has(wordKey(payee)) || isAccountName(payee));
    const row: RawRow = {
      line,
      account: cleanCell(cell('account')),
      date: parseDateInOrder(cell('date'), 'ymd'),
      name: cleanName(payee),
      amount: amount === null ? null : withoutNegativeZero(-amount),
      note: cleanNote(notes.slice((total ?? part)?.[0].length ?? 0)),
      categoryKey: total
        ? null
        : (keys.getKey(cell('category_group'), cell('category')) ?? (transfer ? keys.getTransferKey() : null)),
    };
    if (total) totals.push({ of: Number(total[1]), row });
    else if (part) {
      const place = placeOf(row, Number(part[2]));
      parts.set(place, [...(parts.get(place) ?? []), { n: Number(part[1]), row }]);
    } else {
      const notReal =
        /^starting balance$/i.test(payee) || (!payee && /^reconciliation balance adjustment$/i.test(notes));
      out.push(single(row, notReal));
    }
  }
  // Every split first takes the parts with its own payee. Only then does one still open look at the
  // rest (a part can have another payee), and never at parts named like another split of the day.
  const join = (split: { of: number; row: RawRow }, mayTake: (part: RawRow) => boolean): boolean => {
    const { of, row } = split;
    if (of < 1 || of > MAX_SPLIT_PARTS || row.amount === null) return false;
    const place = placeOf(row, of);
    const left = parts.get(place) ?? [];
    const found = findSplitParts(
      toCents(row.amount),
      of,
      left.filter((p) => mayTake(p.row)),
    );
    if (!found) return false;
    const rest = left.filter((p) => !found.includes(p.row));
    parts.set(place, rest);
    out.push(joinSplit(row, found));
    return true;
  };
  const open = totals.filter((split) => !join(split, (part) => part.name === split.row.name));
  for (const split of open) {
    const others = totals.filter(
      (t) => t !== split && t.row.account === split.row.account && t.row.date === split.row.date,
    );
    if (!join(split, (part) => part.name === split.row.name || !others.some((t) => t.row.name === part.name)))
      out.push(unreadableSplit(split.row));
  }
  // A part whose total isn't in the file, or couldn't be told apart: never saved on its own.
  for (const { row } of [...parts.values()].flat()) out.push(unreadableSplit(row));
  return out.sort((a, b) => a.line - b.line);
}

// ---- Any of them -----------------------------------------------------------------------

/**
 * Reads another app's export, or null when the file isn't one. dateOrder: how its dates are written,
 * guessed when null (Actual always writes the year first). isAccountName: whether you have an account
 * of that name, any kind, to tell a transfer when the file has only one side of it. 400 for a file with too many rows.
 */
export function readAppExport(
  text: string,
  { dateOrder, isAccountName }: { dateOrder: ImportDateOrder | null; isAccountName: (name: string) => boolean },
): AppExport | null {
  const table = readCsvTable(text);
  if (!table) return null;
  const headers = table.headers.map((h) => h.toLowerCase());
  const app = detectApp(headers);
  if (!app) return null;
  if (table.rows.length > MAX_APP_IMPORT_ROWS) {
    throw badRequest(`That file has over ${MAX_APP_IMPORT_ROWS.toLocaleString('en-US')} rows, too many to import`);
  }
  const at = new Map(headers.map((h, i) => [h, i]));
  const rows: AppRow[] = table.rows.map(({ line, cells }) => ({
    line,
    cell: (column) => cells[at.get(column) ?? -1] ?? '',
  }));
  const order = app === 'actual' ? 'ymd' : (dateOrder ?? guessDateOrder(rows.map((r) => r.cell('date'))));
  const keys = new CategoryKeys();
  const read =
    app === 'ynab'
      ? readYnabRows(rows, order, keys)
      : app === 'mint'
        ? readMintRows(rows, order, keys)
        : readActualRows(rows, keys, isAccountName);
  return { app, dateOrder: order, categories: keys.categories, rows: read };
}
