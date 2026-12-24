// Money helpers. Amounts are dollars as numbers; round2 rounds to whole cents.
export const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Dollars to whole cents, for adding amounts up without floating-point drift. */
export const toCents = (n: number): number => Math.round(Number(n) * 100);

/** Cents back to dollars. */
export const fromCents = (c: number): number => c / 100;

/** The total of one amount from each row, rounded to cents. A null amount counts as 0. */
export const sumMoney = <T>(rows: T[], amountOf: (row: T) => number | null): number =>
  round2(rows.reduce((s, r) => s + (amountOf(r) ?? 0), 0));

// ---- Formatting, for text the app shows ------------------------------------------

/** '$1,234.50': the amount without its sign, with cents. */
export const formatMoneyAbs = (n: number): string =>
  `$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** '$1,235': the amount without its sign, rounded to whole dollars. */
export const formatMoneyWholeAbs = (n: number): string => `$${Math.round(Math.abs(n)).toLocaleString('en-US')}`;

/**
 * '$1,235': rounded to whole dollars, keeping the sign ('$-5' for -5). Math.round takes
 * -2.5 to -2, so this gives '$-2' where formatMoneyWholeAbs(-2.5) gives '$3'.
 */
export const formatMoneyWhole = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;

/** Rounded to the nearest `step` dollars: roundToStep(637, 10) is 640. */
export const roundToStep = (n: number, step: number): number => Math.round(n / step) * step;

/** Rounded up to the next `step` dollars: roundUpToStep(211.4, 5) is 215. */
export const roundUpToStep = (n: number, step: number): number => Math.ceil(round2(n) / step) * step;

// ---- Reading amounts people and banks wrote ---------------------------------------------

/**
 * A written amount as a number, keeping its sign: '$1,234.50', '-12.00', '(12.00)' and
 * '12.00-' (both negative), '12,50' (comma for cents). Null for a blank or anything else.
 */
export function parseMoney(text: string): number | null {
  let s = text.trim().replace(/[$€£\s]/g, '');
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) [negative, s] = [true, s.slice(1, -1)];
  if (s.endsWith('-')) [negative, s] = [true, s.slice(0, -1)];
  if (s.startsWith('-')) [negative, s] = [!negative, s.slice(1)];
  else if (s.startsWith('+')) s = s.slice(1);
  // A comma for cents (12,50) and no point: a European bank's file.
  if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(s)) return null;
  const n = round2(Number(s));
  return negative && n !== 0 ? -n : n;
}

/**
 * The amounts a search like '84', '$84.1' or '1,234.50' looks for, in cents: '84' is anything from
 * $84.00 to $84.99, '84.1' from $84.10 to $84.19. Null when the text isn't an amount. The web app
 * reads it the same way (web/src/utils/format.ts).
 */
export function parseAmountSearch(text: string): { from: number; to: number } | null {
  const typed = /^[-−+]?\$?(\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{0,2}))?$/.exec(text.trim());
  if (!typed) return null;
  const [, dollars, cents = ''] = typed;
  const from = Number(dollars.replaceAll(',', '')) * 100 + Number(cents.padEnd(2, '0'));
  return { from, to: from + 10 ** (2 - cents.length) - 1 };
}
