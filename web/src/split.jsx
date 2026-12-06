import { useState } from 'react';
import { api } from './api/client.ts';
import { ErrorNote, CategoryIcon } from './components.jsx';
import { TAX_TAG_OPTIONS } from './constants.ts';
import { FundSelect } from './funds.jsx';
import { fmt } from './utils/format.ts';

const toCents = (s) => Math.round(Number(s || 0) * 100);
const fromCents = (c) => (c / 100).toFixed(2);

// "Groceries, Shopping +1" for a split's list row.
export function splitLabel(splits) {
  const names = [...new Set(splits.map((s) => s.category || 'Uncategorized'))];
  return names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
}

// The parts of a split transaction, for the transaction sheet.
export function SplitParts({ txn }) {
  const sign = txn.amount < 0 ? -1 : 1;
  return (
    <ul className="list tight split-parts">
      {txn.splits.map((s) => (
        <li key={s.id}>
          <CategoryIcon name={s.category} small />
          <div className="txn-main">
            <span className="txn-name">{s.category || 'Uncategorized'}</span>
            {(s.note || s.fund) && (
              <span className="txn-meta muted">{[s.note, s.fund && `🪣 ${s.fund}`].filter(Boolean).join(' · ')}</span>
            )}
          </div>
          <span className={sign < 0 ? 'amount pos' : 'amount'}>{sign < 0 ? `+${fmt(-s.amount)}` : fmt(s.amount)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Split one charge across categories. Amounts are typed as positive numbers
 * and sent with the charge's sign (so refunds split the same way).
 */
export function SplitEditor({ txn, categories, funds, onCancel, onSaved }) {
  const sign = txn.amount < 0 ? -1 : 1;
  const totalCents = Math.abs(toCents(txn.amount));
  const [parts, setParts] = useState(() =>
    txn.splits?.length
      ? txn.splits.map((s) => ({
          category_id: s.category_id ?? '',
          amount: fromCents(Math.abs(toCents(s.amount))),
          note: s.note ?? '',
          tax_tag: s.tax_tag ?? '',
          fund_id: s.fund_id ?? '',
        }))
      : [
          {
            category_id: txn.category_id ?? '',
            amount: fromCents(totalCents),
            note: '',
            tax_tag: '',
            fund_id: txn.fund_id ?? '',
          },
          { category_id: '', amount: '', note: '', tax_tag: '', fund_id: '' },
        ],
  );
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const used = parts.reduce((s, p) => s + toCents(p.amount), 0);
  // The first part starts with the whole amount; adding to another part takes
  // it from the first until you edit the first yourself.
  const [firstTouched, setFirstTouched] = useState(Boolean(txn.splits?.length));
  const left = totalCents - used;

  const update = (i, changes) =>
    setParts((ps) => {
      const next = ps.map((p, j) => (j === i ? { ...p, ...changes } : p));
      if (i !== 0 && 'amount' in changes && !firstTouched) {
        const others = next.slice(1).reduce((s, p) => s + toCents(p.amount), 0);
        next[0] = { ...next[0], amount: fromCents(Math.max(0, totalCents - others)) };
      }
      return next;
    });
  const add = () =>
    setParts((ps) => [
      ...ps,
      { category_id: '', amount: left > 0 && firstTouched ? fromCents(left) : '', note: '', tax_tag: '', fund_id: '' },
    ]);
  const remove = (i) =>
    setParts((ps) => {
      const next = ps.filter((_, j) => j !== i);
      if (!firstTouched && next.length) {
        const others = next.slice(1).reduce((s, p) => s + toCents(p.amount), 0);
        next[0] = { ...next[0], amount: fromCents(Math.max(0, totalCents - others)) };
      }
      return next;
    });
  const fillRest = (i) => update(i, { amount: fromCents(toCents(parts[i].amount) + left) });

  const ready = parts.length >= 2 && left === 0 && parts.every((p) => p.category_id && toCents(p.amount) > 0);

  const save = async (splits) => {
    setSaving(true);
    try {
      await api(`/transactions/${encodeURIComponent(txn.transaction_id)}/splits`, { method: 'PUT', body: { splits } });
      onSaved();
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  };
  const submit = (e) => {
    e.preventDefault();
    if (!ready) return;
    save(
      parts.map((p) => ({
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
                <option key={c.id} value={c.id}>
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
            {parts.length > 2 && (
              <button type="button" className="icon-btn" onClick={() => remove(i)} aria-label={`Remove part ${i + 1}`}>
                ×
              </button>
            )}
          </div>
          <div className="split-row extra">
            <input
              placeholder="Note (optional)"
              value={p.note}
              maxLength={200}
              aria-label={`Note for part ${i + 1}`}
              onChange={(e) => update(i, { note: e.target.value })}
            />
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
          </div>
          {funds?.funds.length > 0 && (
            <div className="split-row extra">
              <FundSelect
                plan={funds}
                value={p.fund_id}
                onChange={(v) => update(i, { fund_id: v })}
                label={`Sinking fund for part ${i + 1}`}
                noneLabel="Fund: none"
                className="tag-select fund-select"
              />
            </div>
          )}
          {left > 0 && firstTouched && i === parts.length - 1 && (
            <button type="button" className="link small" onClick={() => fillRest(i)}>
              Put the {fmt(left / 100)} left here
            </button>
          )}
        </fieldset>
      ))}
      <div className={`split-left${left === 0 ? ' done' : left < 0 ? ' over' : ''}`} role="status">
        {left === 0
          ? 'All assigned ✓'
          : left > 0
            ? `${fmt(left / 100)} left to assign`
            : `${fmt(-left / 100)} too much`}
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
      {txn.splits?.length > 0 && (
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
