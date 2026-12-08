// Money helpers. Amounts are dollars as numbers; round2 rounds to whole cents.
export const round2 = (n: number): number => Math.round(n * 100) / 100;
