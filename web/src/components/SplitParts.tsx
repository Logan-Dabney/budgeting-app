import { CategoryIcon } from './CategoryIcon.tsx';
import { fundEmoji } from './FundSelect.tsx';
import { fmt } from '../utils/format.ts';
import type { FundPlan } from '../../../shared/types/funds.ts';

// One part of a split transaction, as the server sends it.
export interface SplitPart {
  id: number;
  category_id: number | null;
  category: string | null;
  amount: number;
  note: string | null;
  tax_tag: string | null;
  fund_id: number | null;
  fund: string | null;
}

// "Groceries, Shopping +1" for a split's list row.
export function splitLabel(splits: { category: string | null }[]) {
  const names = [...new Set(splits.map((s) => s.category || 'Uncategorized'))];
  return names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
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
            {(s.note || s.fund) && (
              <span className="txn-meta muted">
                {[s.note, s.fund && `${fundEmoji(funds, s.fund_id)} ${s.fund}`].filter(Boolean).join(' · ')}
              </span>
            )}
          </div>
          <span className={sign < 0 ? 'amount pos' : 'amount'}>{sign < 0 ? `+${fmt(-s.amount)}` : fmt(s.amount)}</span>
        </li>
      ))}
    </ul>
  );
}
