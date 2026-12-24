import { shortDateWithYear } from '../utils/dates.ts';

/** Under a change in net worth: who made an account private since it starts, which took its balance out. */
export function WentPrivate({
  accounts = [],
  what = 'Net worth',
}: {
  accounts?: { person: string; date: string }[];
  what?: string;
}) {
  if (!accounts.length) return null;
  const counts = new Map<string, number>();
  for (const a of accounts) {
    const key = JSON.stringify([a.person, a.date]);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const said = [...counts].map(([key, count]) => {
    const [person, date] = JSON.parse(key) as [string, string];
    return `${person} made ${count === 1 ? 'an account' : `${count} accounts`} private on ${shortDateWithYear(date)}`;
  });
  return (
    <p className="muted small">
      {said.join(', and ')}. {what} leaves {accounts.length === 1 ? 'it' : 'them'} out from then on, so part of this
      change isn’t money made or lost.
    </p>
  );
}
