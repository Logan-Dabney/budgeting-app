// Writing CSV files people open in a spreadsheet app.

/** One cell's value: null is an empty cell. */
export type CsvCell = string | number | null;

/** One cell, quoted when it holds a comma, quote or line break. */
export function formatCsvCell(v: CsvCell): string {
  if (v == null) return '';
  let s = String(v);
  // Stop spreadsheet apps treating a merchant name as a formula.
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** A whole file: rows joined with CRLF, ending in one. */
export function formatCsv(rows: CsvCell[][]): string {
  return `${rows.map((r) => r.map(formatCsvCell).join(',')).join('\r\n')}\r\n`;
}

// ---- Reading CSV files a bank or another app wrote ----------------------------------

/**
 * The rows of a CSV file, each a list of cells. Handles quoted cells (with commas, quotes and
 * line breaks inside), CRLF or LF line ends and a byte order mark. The separator is a comma,
 * or a semicolon or tab when the first lines have more of those. Blank lines are left out.
 */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  // Over the first lines, not just one: some banks put a line about the account first.
  const head = src.split(/\r?\n/, 10).join('\n');
  const count = (ch: string) => head.split(ch).length - 1;
  const sep = [';', '\t'].find((ch) => count(ch) > count(',')) ?? ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    row = [];
    cell = '';
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      endRow();
    } else cell += ch;
  }
  if (cell !== '' || row.length) endRow();
  return rows;
}
