import { shortDateWithYear } from '../utils/dates.ts';

// How many it names; the rest are counted.
const MAX_ACCOUNTS_NAMED = 3;

/**
 * Under a change in net worth: the accounts added since it starts. Each came with its whole balance,
 * which isn't money made or lost. One you removed and linked again is here too, so this doesn't say
 * how much of the change is theirs.
 */
export function AccountsAdded({ accounts }: { accounts: { name: string; date: string | null }[] }) {
  if (!accounts.length) return null;
  const named = accounts.slice(0, MAX_ACCOUNTS_NAMED);
  const more = accounts.length - named.length;
  return (
    <p className="muted small">
      {accounts.length === 1 ? 'An account' : 'Accounts'} added since then can change this number:{' '}
      {named.map((a) => `${a.name} (${a.date ? shortDateWithYear(a.date) : 'date not known'})`).join(', ')}
      {more > 0 && ` and ${more} more`}.
    </p>
  );
}
