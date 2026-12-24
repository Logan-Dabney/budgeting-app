// Showing money.
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
// Negative amounts get a real minus sign ('−$45'), not Intl's hyphen. One that rounds to 0 gets no
// sign ('$0', not '−$0'). Intl's signDisplay 'negative' does this too, but older browsers throw on it.
const withMinus = (text: string) => (/[1-9]/.test(text) ? text.replace('-', '−') : text.replace('-', ''));
export const fmt = (n: number | null | undefined) => withMinus(money.format(n ?? 0));
export const fmt0 = (n: number | null | undefined) => withMinus(money0.format(n ?? 0));

// '+$120' or '−$45', with a real minus sign. Pass fmt0 for whole dollars.
export const signedMoney = (n: number, format: (n: number) => string = fmt) =>
  `${n < 0 ? '−' : '+'}${format(Math.abs(n))}`;

// The colour class of a change: more is green, less is red, none is plain.
export const tone = (n: number) => (n > 0 ? 'pos' : n < 0 ? 'neg' : '');

// '1 category', '3 categories': a count and its word.
export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

// What's typed into a money field, keeping only digits and points ('$1,234.50' is '1234.50').
export const keepAmountChars = (text: string): string => text.replace(/[^0-9.]/g, '');

// An amount typed into a money field ('212', '212.50'): not empty, one number, 0 or more.
export const isAmountText = (text: string): boolean => text.trim() !== '' && Number(text) >= 0;

// A card or loan: its balance is what you owe.
export const isDebt = (a: { type?: string | null }) => a.type === 'credit' || a.type === 'loan';

// What a list of accounts adds up to: what you have, less what you owe.
export const netBalance = (list: { type: string | null; balance_current: number | null }[]) =>
  list.reduce((sum, a) => {
    if (a.balance_current == null) return sum;
    return sum + (isDebt(a) ? -a.balance_current : a.balance_current);
  }, 0);

// Whole cents, so sums of amounts come out exact; and back to the text of a money field ('12.50').
export const toCents = (amount: string | number): number => Math.round(Number(amount || 0) * 100);
export const centsToText = (cents: number): string => (cents / 100).toFixed(2);

// 'Sam', 'Sam and Lee', 'Sam, Lee and Kim'.
export const listNames = (names: string[]): string =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/**
 * The amounts a search like '84', '$84.1' or '1,234.50' looks for, in cents: '84' is anything from
 * $84.00 to $84.99, '84.1' from $84.10 to $84.19. Null when the text isn't an amount. The server
 * reads it the same way (server/src/utils/money.ts).
 */
export function parseAmountSearch(text: string): { from: number; to: number } | null {
  const typed = /^[-−+]?\$?(\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{0,2}))?$/.exec(text.trim());
  if (!typed) return null;
  const [, dollars, cents = ''] = typed;
  const from = Number(dollars.replaceAll(',', '')) * 100 + Number(cents.padEnd(2, '0'));
  return { from, to: from + 10 ** (2 - cents.length) - 1 };
}
