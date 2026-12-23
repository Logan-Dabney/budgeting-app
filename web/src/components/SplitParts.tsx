import { CategoryIcon } from './CategoryIcon.tsx';
import { fundEmoji } from './FundSelect.tsx';
import { fmt, listNames, toCents } from '../utils/format.ts';
import type { FundPlan } from '../../../shared/types/funds.ts';
import type { SplitPart } from '../types/splits.ts';

// "Groceries, Shopping +1" for a split's list row.
export function splitLabel(splits: { category: string | null }[]) {
  const names = [...new Set(splits.map((s) => s.category || 'Uncategorized'))];
  return names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
}

// Whether it counts in more than one category. A charge someone owes you a part of has parts too, but
// with all of them in one category it reads like any other charge.
export function isSplit(splits: SplitPart[] = []) {
  if (!splits.some((s) => s.owed_by)) return splits.length > 0;
  return new Set(splits.map((s) => s.category_id)).size > 1;
}

const remaining = (s: SplitPart) => (toCents(s.amount) - toCents(s.paid_back)) / 100;

// "$90 owed by Sam"; once nothing is open, "Sam paid you back" or "$14 not expected from Sam"; null when nobody owes you a part.
export function owedLabel(splits: SplitPart[] = []) {
  const owed = splits.filter((s) => s.owed_by);
  if (!owed.length) return null;
  const names = (parts: SplitPart[]) => listNames([...new Set(parts.map((s) => s.owed_by ?? ''))]);
  const open = owed.filter((s) => !s.owed_closed_on && remaining(s) > 0);
  if (open.length) return `${fmt(open.reduce((sum, s) => sum + remaining(s), 0))} owed by ${names(open)}`;
  const never = owed.filter((s) => remaining(s) > 0);
  if (!never.length) return `${names(owed)} paid you back`;
  return `${fmt(never.reduce((sum, s) => sum + remaining(s), 0))} not expected from ${names(never)}`;
}

// The parts of a split transaction, for the transaction sheet.
export function SplitParts({ txn, funds }: { txn: { amount: number; splits?: SplitPart[] }; funds: FundPlan | null }) {
  const sign = txn.amount < 0 ? -1 : 1;
  return (
    <ul className="list tight split-parts">
      {(txn.splits ?? []).map((s) => (
        <li key={s.id}>
          <CategoryIcon name={s.category} small />
          <div className="txn-main">
            <span className="txn-name">{s.category || 'Uncategorized'}</span>
            {(s.owed_by || s.note || s.fund) && (
              <span className="txn-meta muted">
                {[s.owed_by && `${s.owed_by}'s part`, s.note, s.fund && `${fundEmoji(funds, s.fund_id)} ${s.fund}`]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            )}
          </div>
          <span className={sign < 0 ? 'amount pos' : 'amount'}>{sign < 0 ? `+${fmt(-s.amount)}` : fmt(s.amount)}</span>
        </li>
      ))}
    </ul>
  );
}
