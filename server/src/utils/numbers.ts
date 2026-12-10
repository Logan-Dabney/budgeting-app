// Number helpers that aren't about money: percentages and statistics.

/** `part` as a percent of `whole`, to one decimal place (12.3); 0 when `whole` is 0. */
export const percentOf = (part: number, whole: number): number => (whole ? Math.round((part / whole) * 1000) / 10 : 0);

/** The middle value (the mean of the middle two for an even count); NaN for an empty list. */
export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** n, with -0 made 0 (so it never shows as "-$0.00"). */
export const withoutNegativeZero = (n: number): number => (n === 0 ? 0 : n);
