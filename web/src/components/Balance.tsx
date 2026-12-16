import { fmt, isDebt } from '../utils/format.ts';

// What you owe shows as a negative amount, as the totals do, so it doesn't rely on red alone.
export function Balance({ account }: { account: { type?: string | null; balance_current?: number | null } }) {
  if (!isDebt(account)) return <strong>{fmt(account.balance_current)}</strong>;
  return (
    <strong className="neg" aria-label={`${fmt(account.balance_current)} owed`}>
      {fmt(-(account.balance_current ?? 0) || 0)}
    </strong>
  );
}
