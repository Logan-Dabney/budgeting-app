import { useState } from 'react';
import type { FormEvent } from 'react';
import type { Category } from '../../../shared/types/categories.ts';
import type { FundPlan } from '../../../shared/types/funds.ts';
import { saveSplits } from '../api/splits.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { FundSelect } from './FundSelect.tsx';
import type { SplitPart, SplitPartInput } from '../types/splits.ts';
import { TAX_TAG_OPTIONS } from '../constants.ts';
import { centsToText, fmt, toCents } from '../utils/format.ts';
import { useError } from '../hooks/useError.ts';

/**
 * Split one charge across categories. Amounts are typed as positive numbers
 * and sent with the charge's sign (so refunds split the same way).
 */
// One part as it's being typed: ids are '' until picked. A part someone owes you (owed_by) keeps its id,
// and with it what they paid back; who owes what is changed in OwedEditor.
interface Part {
  id?: number;
  owed_by?: string;
  paid_back?: number;
  category_id: number | string;
  amount: string;
  note: string;
  tax_tag: string;
  fund_id: number | string;
}

export function SplitEditor({
  txn,
  categories,
  funds,
  onCancel,
  onSaved,
  onRemoved,
}: {
  txn: {
    transaction_id: string;
    amount: number;
    category_id: number | null;
    fund_id: number | null;
    splits?: SplitPart[];
  };
  categories: Category[];
  funds: FundPlan | null;
  onCancel: () => void;
  onSaved: () => void;
  /** After "Remove the split", with the parts it had, so they can be put back. */
  onRemoved: (previous: SplitPart[]) => void;
}) {
  const sign = txn.amount < 0 ? -1 : 1;
  const totalCents = Math.abs(toCents(txn.amount));
  const [parts, setParts] = useState<Part[]>(() =>
    txn.splits?.length
      ? txn.splits.map((s) => ({
          category_id: s.category_id ?? '',
          amount: centsToText(Math.abs(toCents(s.amount))),
          note: s.note ?? '',
          tax_tag: s.tax_tag ?? '',
          fund_id: s.fund_id ?? '',
          id: s.id,
          ...(s.owed_by ? { owed_by: s.owed_by, paid_back: s.paid_back } : {}),
        }))
      : [
          {
            category_id: txn.category_id ?? '',
            amount: centsToText(totalCents),
            note: '',
            tax_tag: '',
            fund_id: txn.fund_id ?? '',
          },
          { category_id: '', amount: '', note: '', tax_tag: '', fund_id: '' },
        ],
  );
  const [error, setError] = useError();
  const [saving, setSaving] = useState(false);

  const used = parts.reduce((s, p) => s + toCents(p.amount), 0);
  // The first part starts with the whole amount; adding to another part takes
  // it from the first until you edit the first yourself.
  const [firstTouched, setFirstTouched] = useState(Boolean(txn.splits?.length));
  const left = totalCents - used;

  const update = (i: number, changes: Partial<Part>) =>
    setParts((ps) => {
      const next = ps.map((p, j) => (j === i ? { ...p, ...changes } : p));
      if (i !== 0 && 'amount' in changes && !firstTouched) {
        const others = next.slice(1).reduce((s, p) => s + toCents(p.amount), 0);
        next[0] = { ...next[0], amount: centsToText(Math.max(0, totalCents - others)) };
      }
      return next;
    });
  const add = () =>
    setParts((ps) => [
      ...ps,
      {
        category_id: '',
        amount: left > 0 && firstTouched ? centsToText(left) : '',
        note: '',
        tax_tag: '',
        fund_id: '',
      },
    ]);
  const remove = (i: number) =>
    setParts((ps) => {
      const next = ps.filter((_, j) => j !== i);
      if (!firstTouched && next.length) {
        const others = next.slice(1).reduce((s, p) => s + toCents(p.amount), 0);
        next[0] = { ...next[0], amount: centsToText(Math.max(0, totalCents - others)) };
      }
      return next;
    });
  const fillRest = (i: number) => update(i, { amount: centsToText(toCents(parts[i].amount) + left) });

  // What still stops Save split, first problem first; null when it can be saved.
  const missingCategory = parts.findIndex((p) => !p.category_id);
  const missingAmount = parts.findIndex((p) => toCents(p.amount) <= 0);
  // Two of your own parts can't share a category; one someone owes you can sit beside yours.
  const sameCategory = (a: Part, b: Part) =>
    !a.owed_by && !b.owed_by && Boolean(a.category_id) && String(a.category_id) === String(b.category_id);
  // A split saved before this check may have two parts in one category: say which to change.
  const repeated = parts.findIndex(
    (p, i) => parts.findIndex((o) => sameCategory(o, p)) < i && !p.owed_by && Boolean(p.category_id),
  );
  const repeatOf = repeated >= 0 ? parts.findIndex((o) => sameCategory(o, parts[repeated])) : -1;
  const underpaid = parts.findIndex((p) => toCents(p.amount) < toCents(p.paid_back ?? 0));
  const problem =
    left > 0
      ? `${fmt(left / 100)} left to assign`
      : left < 0
        ? `${fmt(-left / 100)} too much`
        : missingCategory >= 0
          ? `Pick a category for part ${missingCategory + 1}`
          : missingAmount >= 0
            ? `Part ${missingAmount + 1} needs an amount`
            : repeated >= 0
              ? `Part ${repeated + 1} has the same category as part ${repeatOf + 1}: pick another`
              : underpaid >= 0
                ? `${parts[underpaid].owed_by} already paid back ${fmt(parts[underpaid].paid_back)} of part ${underpaid + 1}`
                : parts.length < 2 && !parts[0]?.owed_by
                  ? 'Add another part'
                  : null;
  const ready = problem === null;

  // One part is enough only when it's all owed to you. What was already paid back can't go.
  const canRemove = (i: number) =>
    !parts[i].paid_back && (parts.length > 2 || (parts.length === 2 && Boolean(parts[1 - i].owed_by)));

  const save = async (splits: SplitPartInput[]) => {
    setSaving(true);
    try {
      await saveSplits(txn.transaction_id, splits, txn.splits);
      if (splits.length) onSaved();
      else onRemoved(txn.splits ?? []);
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    save(
      parts.map((p) => ({
        ...(p.id ? { id: p.id } : {}),
        category_id: Number(p.category_id),
        amount: (sign * toCents(p.amount)) / 100,
        note: p.note.trim() || null,
        tax_tag: p.tax_tag || null,
        fund_id: p.fund_id ? Number(p.fund_id) : null,
      })),
    );
  };

  return (
    <form className="form split-editor" onSubmit={submit}>
      <p className="muted small">
        Split {fmt(Math.abs(txn.amount))} across categories. Each part counts toward its own budget
        {funds?.funds.length ? ', or comes out of a sinking fund' : ''}.
      </p>
      {parts.map((p, i) => (
        <fieldset key={i} className="split-part">
          <legend className="sr-only">Part {i + 1}</legend>
          {p.owed_by && <p className="split-owed">{p.owed_by} owes you this part</p>}
          <div className="split-row">
            <select
              value={p.category_id}
              onChange={(e) => update(i, { category_id: e.target.value })}
              aria-label={`Category for part ${i + 1}`}
            >
              <option value="" disabled>
                Category…
              </option>
              {categories.map((c) => (
                // A category another part already has can't be picked twice, and only spending can be owed to you.
                <option
                  key={c.id}
                  value={c.id}
                  disabled={
                    p.owed_by
                      ? c.kind !== 'expense'
                      : parts.some((o, j) => j !== i && !o.owed_by && String(o.category_id) === String(c.id))
                  }
                >
                  {c.name}
                </option>
              ))}
            </select>
            <div className="money-input small">
              <span aria-hidden="true">$</span>
              <input
                inputMode="decimal"
                placeholder="0.00"
                value={p.amount}
                aria-label={`Amount for part ${i + 1}`}
                onChange={(e) => {
                  if (i === 0) setFirstTouched(true);
                  update(i, { amount: e.target.value.replace(/[^0-9.]/g, '') });
                }}
              />
            </div>
            {canRemove(i) && (
              <button type="button" className="icon-btn" onClick={() => remove(i)} aria-label={`Remove part ${i + 1}`}>
                ×
              </button>
            )}
          </div>
          <input
            className="split-note"
            placeholder="Note (optional)"
            value={p.note}
            maxLength={200}
            aria-label={`Note for part ${i + 1}`}
            onChange={(e) => update(i, { note: e.target.value })}
          />
          <div className="split-row extra">
            <select
              className="tag-select"
              value={p.tax_tag}
              onChange={(e) => update(i, { tax_tag: e.target.value })}
              aria-label={`Tax tag for part ${i + 1}`}
            >
              <option value="">Tax: same as charge</option>
              <option value="none">Not tax-related</option>
              {TAX_TAG_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
            {(funds?.funds.length ?? 0) > 0 && (
              <FundSelect
                plan={funds}
                value={p.fund_id}
                onChange={(v) => update(i, { fund_id: v })}
                label={`Sinking fund for part ${i + 1}`}
                noneLabel="Fund: none"
                className="tag-select fund-select"
              />
            )}
          </div>
          {left > 0 && firstTouched && i === parts.length - 1 && (
            <button type="button" className="link small" onClick={() => fillRest(i)}>
              Put the {fmt(left / 100)} left here
            </button>
          )}
        </fieldset>
      ))}
      <div className={`split-left${ready ? ' done' : left < 0 ? ' over' : ''}`} role="status">
        {problem ?? 'All assigned ✓'}
      </div>
      {parts.length < 20 && (
        <button type="button" className="secondary" onClick={add}>
          Add a part
        </button>
      )}
      <ErrorNote error={error} />
      <button className="primary" disabled={!ready || saving}>
        {saving ? 'Saving…' : 'Save split'}
      </button>
      {(txn.splits?.length ?? 0) > 0 && !txn.splits?.some((s) => s.owed_by) && (
        <button type="button" className="secondary danger" onClick={() => save([])} disabled={saving}>
          Remove the split
        </button>
      )}
      <button type="button" className="link" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}
