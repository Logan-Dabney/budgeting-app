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
