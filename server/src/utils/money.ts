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
