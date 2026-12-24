import { useState } from 'react';
import type { FormEvent } from 'react';
import type { Category } from '../../../shared/types/categories.ts';
import type { FundPlan } from '../../../shared/types/funds.ts';
import type { SharedBalance } from '../../../shared/types/shared-costs.ts';
import type { BulkChange, BulkFields } from '../../../shared/types/transactions.ts';
import { changeTransactions } from '../api/transactions.ts';
import { TAX_TAG_OPTIONS } from '../constants.ts';
import { useError } from '../hooks/useError.ts';
import type { SplitPart } from '../types/splits.ts';
import { plural } from '../utils/format.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { FundSelect } from './FundSelect.tsx';
import { Sheet } from './Sheet.tsx';

// Every picker starts here: what you don't touch stays as it is on each transaction.
const LEAVE = 'leave';
const LEAVE_OPTION = <option value={LEAVE}>Leave as is</option>;

const NOT_SHARED = 'no';
function shareOf(value: string): BulkFields['share'] {
  if (value === NOT_SHARED) return null;
  const [id, part] = value.split(' ');
  return { person_id: Number(id), part: part === 'all' ? 'all' : 'usual' };
}

/** Changes the transactions you selected in Activity, all in one Save. */
export function BulkEditSheet({
  txns,
  categories,
  funds,
  people,
  onClose,
  onSaved,
}: {
  txns: { transaction_id: string; hidden: number; splits?: SplitPart[] }[];
  categories: Category[];
  funds: FundPlan | null;
  /** Who you can share them with: everyone else who uses the app. */
  people: SharedBalance[];
  onClose: () => void;
  onSaved: (res: BulkChange) => void;
}) {
  const [categoryId, setCategoryId] = useState(LEAVE);
  const [fundId, setFundId] = useState(LEAVE);
  const [taxTag, setTaxTag] = useState(LEAVE);
  const [hide, setHide] = useState(LEAVE);
  // A person's id and their part ("2 usual"), or NOT_SHARED.
  const [share, setShare] = useState(LEAVE);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();

  // Split charges and ones someone owes you for keep their own category and fund.
  const withParts = txns.filter((t) => t.splits?.length).length;
  const allParts = withParts === txns.length;
  const hiddenCount = txns.filter((t) => t.hidden).length;
  const change: BulkFields = {
    ...(categoryId !== LEAVE && { category_id: Number(categoryId) }),
    ...(fundId !== LEAVE && { fund_id: fundId ? Number(fundId) : null }),
    ...(taxTag !== LEAVE && { tax_tag: taxTag }),
    ...(hide !== LEAVE && { hidden: hide === 'hide' }),
    ...(share !== LEAVE && { share: shareOf(share) }),
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      onSaved(
        await changeTransactions(
          txns.map((t) => t.transaction_id),
          change,
        ),
      );
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  };

  return (
    <Sheet title={`Change ${plural(txns.length, 'transaction')}`} onClose={onClose}>
      <form className="form" onSubmit={save}>
        {withParts > 0 && (
          <p className="note">
            {allParts
              ? 'These are split, or someone owes you for them, so they keep their category and fund.'
              : `${withParts} of these ${withParts === 1 ? 'is' : 'are'} split, or someone owes you for ${withParts === 1 ? 'it' : 'them'}. ${withParts === 1 ? 'It keeps its' : 'They keep their'} category and fund.`}
          </p>
        )}
        {!allParts && (
          <>
            <label htmlFor="bulk-cat">Category</label>
            <select id="bulk-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {LEAVE_OPTION}
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            {(funds?.funds.length ?? 0) > 0 && (
              <>
                <label htmlFor="bulk-fund">Paid from a sinking fund</label>
                <FundSelect
                  id="bulk-fund"
                  plan={funds}
                  value={fundId}
                  onChange={setFundId}
                  noneLabel="No, it's everyday spending"
                  first={LEAVE_OPTION}
                />
              </>
            )}
          </>
        )}
        <label htmlFor="bulk-tax">Tax tag</label>
        <select id="bulk-tax" value={taxTag} onChange={(e) => setTaxTag(e.target.value)}>
          {LEAVE_OPTION}
          <option value="none">Not tax-related</option>
          {TAX_TAG_OPTIONS.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        {people.length > 0 && (
          <>
            <label htmlFor="bulk-share">
              Share with {people.length > 1 ? 'someone who uses the app' : people[0].name}
            </label>
            <select id="bulk-share" value={share} onChange={(e) => setShare(e.target.value)}>
              {LEAVE_OPTION}
              {people.flatMap(({ person_id: id, name, their_percent: theirs }) => {
                const who = people.length > 1 ? `${name}: ` : '';
                const usual = theirs === 50 ? 'Half' : `You ${100 - theirs}%, ${name} ${theirs}%`;
                return [
                  <option key={`${id} usual`} value={`${id} usual`}>
                    {who}
                    {usual}
                  </option>,
                  <option key={`${id} all`} value={`${id} all`}>
                    {who}All, for whoever didn’t pay
                  </option>,
                ];
              })}
              <option value={NOT_SHARED}>Don’t share</option>
            </select>
            {share !== LEAVE && share !== NOT_SHARED && (
              <p className="muted small">Only spending from an account of one of you can be shared.</p>
            )}
          </>
        )}
        <label htmlFor="bulk-hide">Hide</label>
        <select id="bulk-hide" value={hide} onChange={(e) => setHide(e.target.value)}>
          {LEAVE_OPTION}
          {hiddenCount < txns.length && <option value="hide">Hide, so they don't count anywhere</option>}
          {hiddenCount > 0 && <option value="show">Unhide</option>}
        </select>
        <ErrorNote error={error} />
        <button className="primary" disabled={!Object.keys(change).length || saving}>
          {saving ? 'Saving…' : `Change ${txns.length}`}
        </button>
      </form>
    </Sheet>
  );
}
