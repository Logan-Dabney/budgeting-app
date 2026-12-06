// Showing money.
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export const fmt = (n: number | null | undefined) => money.format(n ?? 0);
export const fmt0 = (n: number | null | undefined) => money0.format(n ?? 0);

// '+$120' or '−$45', with a real minus sign. Pass fmt0 for whole dollars.
export const signedMoney = (n: number, format: (n: number) => string = fmt) =>
  `${n < 0 ? '−' : '+'}${format(Math.abs(n))}`;
