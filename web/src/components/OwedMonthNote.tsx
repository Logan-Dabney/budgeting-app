import type { MonthOwed } from '../../../shared/types/owed.ts';
import { fmt } from '../utils/format.ts';

// Why a month's leftover isn't income less spending: you paid for others, or they paid you back.
// `explained`: the month's own message says what is still owed.
export function OwedMonthNote({ owed, explained = false }: { owed: MonthOwed; explained?: boolean }) {
  const parts = [
    owed.held_back > 0 && `leaves out ${fmt(owed.held_back)} you paid for other people`,
    owed.paid_back > 0 && `includes ${fmt(owed.paid_back)} people paid you back`,
  ].filter(Boolean);
  // Paid back in another month (or in cash), so it isn't in this one's numbers.
  const later = owed.held_back - owed.still_owed - owed.paid_back >= 0.01;
  const stillOwed = owed.still_owed > 0 && !explained;
  if (!parts.length && !stillOwed) return null;
  return (
    <p className="muted small">
      {parts.length > 0 && `This ${parts.join(' and ')}. `}
      {later && 'What they pay back counts in the month it comes in. '}
      {stillOwed && `${fmt(owed.still_owed)} is still owed to you.`}
    </p>
  );
}
