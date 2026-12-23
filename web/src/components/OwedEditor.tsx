import { useState } from 'react';
import type { FormEvent } from 'react';
import type { Category } from '../../../shared/types/categories.ts';
import type { SplitPart, SplitPartInput } from '../types/splits.ts';
import { api } from '../api/client.ts';
import { saveSplits } from '../api/splits.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { MAX_OWED_BY_LENGTH } from '../constants.ts';
import { centsToText, fmt, keepAmountChars, listNames, toCents } from '../utils/format.ts';
import { toError } from '../utils/errors.ts';
import { useError } from '../hooks/useError.ts';

interface Charge {
  transaction_id: string;
  amount: number;
  category_id: number | null;
  fund_id: number | null;
  splits?: SplitPart[];
}

// The most parts a charge can have (the server's limit).
const MAX_PARTS = 20;

// Someone who owes you a part, with the category their part is in.
interface Share {
  id?: number;
  name: string;
  cents: number;
  category_id: number;
}

/** What each category of the charge comes to, in cents, yours and owed together. */
function categoryTotals(parts: SplitPartInput[]): Map<number | null, number> {
  const totals = new Map<number | null, number>();
  for (const p of parts) totals.set(p.category_id, (totals.get(p.category_id) ?? 0) + toCents(p.amount));
  return totals;
}

/**
 * The charge's parts once these people owe you these amounts. Each comes out of your own part in the same
 * category, which goes when nothing of it is left and comes back when they owe less.
 */
export function partsWithShares(before: SplitPartInput[], shares: Share[]): SplitPartInput[] {
  const out: SplitPartInput[] = [];
  for (const [category, total] of categoryTotals(before)) {
    const inCategory = before.filter((p) => p.category_id === category);
    const yours = inCategory.filter((p) => !p.owed_by);
    const theirs = shares.filter((s) => s.category_id === category);
    // A new part keeps what the charge had: its fund and its tax tag. The note stays on yours.
    const { fund_id, tax_tag } = yours[0] ?? inCategory[0];
    let left = total - theirs.reduce((sum, s) => sum + s.cents, 0);
    yours.forEach((p, i) => {
      const cents = i === yours.length - 1 ? left : Math.min(left, toCents(p.amount));
      left -= cents;
      if (cents > 0) out.push({ ...p, amount: cents / 100 });
    });
    if (!yours.length && left > 0)
      out.push({ category_id: category, amount: left / 100, note: null, tax_tag, fund_id, owed_by: null });
    for (const s of theirs) {
      // Theirs from before keeps what it had, also when it moves to this category.
      const old = before.find((p) => p.id !== undefined && p.id === s.id);
      out.push({
        ...(old ?? { note: null, tax_tag, fund_id }),
        category_id: category,
        amount: s.cents / 100,
        owed_by: s.name,
      });
    }
  }
  return out;
}

/** What saving who owes you did, for the message and for Undo. */
export interface OwedSaved {
  message: string;
  now: SplitPart[];
  /** What else on the charge changed with it. */
  category_id?: number;
  fund?: boolean;
  tax?: boolean;
}

// Who owes you for a charge, and how much: a name and an amount each, with Half and All of it.
export function OwedEditor({
  txn,
  picked: picks,
  categories,
  onCancel,
  onSaved,
}: {
  txn: Charge;
  /** The category and fund picked in the sheet but not saved yet. */
  picked: { category_id: number | null; fund_id: number | null };
  categories: Category[];
  onCancel: () => void;
  onSaved: (res: OwedSaved) => void;
}) {
  const splits = txn.splits ?? [];
  const isSpending = (id: number | null) => categories.some((c) => c.id === id && c.kind === 'expense');
  const wasOwed = splits.some((s) => s.owed_by);
  // Only spending can be owed back, so a charge in Transfers or without a category gets one first.
  const needsCategory = !splits.length && !isSpending(txn.category_id);
  const [picked, setPicked] = useState(isSpending(picks.category_id) ? String(picks.category_id) : '');
  const before: SplitPartInput[] = splits.length
    ? splits.map(({ id, category_id, amount, note, tax_tag, fund_id, owed_by }) => ({
        id,
        category_id,
        amount,
        note,
        tax_tag,
        fund_id,
        owed_by,
      }))
    : [
        {
          category_id: needsCategory ? Number(picked) || null : txn.category_id,
          amount: txn.amount,
          note: null,
          tax_tag: null,
          fund_id: picks.fund_id,
        },
      ];
  const totals = categoryTotals(before);
  // Where a share can come from: more than one only when the charge is split across categories.
  const sources = [...totals.keys()].filter((id): id is number => isSpending(id));
  const nameOf = (id: number) => categories.find((c) => c.id === id)?.name ?? '';

  const emptyRow = { name: '', amount: '', category: '' };
  const [rows, setRows] = useState<{ id?: number; name: string; amount: string; category: string }[]>(() => {
    const owed = splits.filter((s) => s.owed_by);
    if (!owed.length) return [emptyRow];
    return owed.map((s) => ({
      id: s.id,
      name: s.owed_by ?? '',
      amount: centsToText(toCents(s.amount)),
      category: String(s.category_id ?? ''),
    }));
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();

  const update = (i: number, changes: Partial<(typeof rows)[number]>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...changes } : r)));
  const categoryOf = (r: (typeof rows)[number]) => Number(r.category || sources[0]);
  const totalOf = (category: number) => totals.get(category) ?? toCents(txn.amount);
  const paidOn = (r: (typeof rows)[number]) => toCents(splits.find((s) => s.id === r.id)?.paid_back ?? 0);
  // What the others in the same category leave for this one.
  const roomFor = (i: number) =>
    totalOf(categoryOf(rows[i])) -
    rows.reduce((sum, r, j) => (j !== i && categoryOf(r) === categoryOf(rows[i]) ? sum + toCents(r.amount) : sum), 0);
  const setHalf = (i: number) => {
    const half = Math.round(totalOf(categoryOf(rows[i])) / 2);
    update(i, { amount: centsToText(Math.max(0, Math.min(half, roomFor(i)))) });
  };

  const all = toCents(txn.amount);
  const owed = rows.reduce((sum, r) => sum + toCents(r.amount), 0);
  const problemWith = (r: (typeof rows)[number], i: number) => {
    const who = r.name.trim() || `Person ${i + 1}`;
    if (!r.name.trim()) return 'Enter who owes you';
    if (roomFor(i) <= 0) return `Nothing is left for ${who}: lower another amount`;
    if (!(toCents(r.amount) > 0)) return `Enter what ${who} owes you`;
    if (toCents(r.amount) < paidOn(r)) return `${who} already paid back ${fmt(paidOn(r) / 100)}`;
    if (roomFor(i) < toCents(r.amount))
      return sources.length > 1
        ? `${nameOf(categoryOf(r))} is only ${fmt(totalOf(categoryOf(r)) / 100)} of this charge`
        : `That's more than the ${fmt(txn.amount)} charge`;
    return null;
  };
  const over = rows.some((r, i) => roomFor(i) < toCents(r.amount));
  const problem = (needsCategory && !picked && 'Pick a category') || rows.map(problemWith).find(Boolean) || null;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (problem) return;
    setSaving(true);
    setError(null);
    const path = `/transactions/${encodeURIComponent(txn.transaction_id)}`;
    const shares = rows.map((r) => ({
      id: r.id,
      name: r.name.trim(),
      cents: toCents(r.amount),
      category_id: categoryOf(r),
    }));
    let now: SplitPart[];
    let parts = partsWithShares(before, shares);
    // Nobody owes you any more, and what's left is one part: an ordinary charge again.
    const [only] = parts;
    const whole = parts.length === 1 && !only.owed_by;
    if (whole) parts = [];
    try {
      now = await saveSplits(txn.transaction_id, parts, splits);
    } catch (err) {
      setError(err);
      setSaving(false);
      return;
    }
    const names = [...new Set(shares.map((s) => s.name))];
    const res: OwedSaved = {
      message: names.length
        ? `${listNames(names)} ${names.length > 1 ? 'owe' : 'owes'} you ${fmt(owed / 100)}.`
        : 'Nobody owes you for this now.',
      now,
    };
    // Then the charge itself: its first spending category and its fund, or what your part had once it's all
    // yours. Who owes you is saved by now, so a failure here is said beside that.
    const category = needsCategory ? Number(picked) : whole ? only.category_id : txn.category_id;
    const fund = whole ? only.fund_id : splits.length ? txn.fund_id : picks.fund_id;
    try {
      if (category !== null && category !== txn.category_id) {
        await api(path, { method: 'PATCH', body: { category_id: category } });
        res.category_id = category;
      }
      if (fund !== txn.fund_id) {
        await api(`${path}/fund`, { method: 'PUT', body: { fund_id: fund } });
        res.fund = true;
      }
      if (whole && only.tax_tag) {
        await api(`${path}/tax`, { method: 'PUT', body: { tag: only.tax_tag } });
        res.tax = true;
      }
    } catch (err) {
      res.message += ` The rest didn't save: ${toError(err).message}`;
    }
    onSaved(res);
  };

  if (!needsCategory && !sources.length)
    return (
      <div className="form">
        <p className="note">Only spending can be owed back to you. Give a part of this a spending category first.</p>
        <button type="button" className="secondary" onClick={onCancel}>
          Back
        </button>
      </div>
    );

  return (
    <form className="form split-editor" onSubmit={save}>
      <p className="muted small">
        What someone owes you isn't your spending. When they pay you back, link the payment and it isn't income either.
      </p>
      {needsCategory && (
        <>
          <label htmlFor="owed-category">What was the charge for?</label>
          <select id="owed-category" value={picked} onChange={(e) => setPicked(e.target.value)}>
            <option value="" disabled>
              Pick a category…
            </option>
            {categories
              .filter((c) => c.kind === 'expense')
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </>
      )}
      {rows.map((r, i) => (
        <fieldset key={i} className="split-part">
          <legend className="sr-only">Person {i + 1}</legend>
          <div className="split-row">
            <input
              className="owed-name"
              placeholder="Who owes you?"
              autoComplete="off"
              autoCapitalize="words"
              value={r.name}
              maxLength={MAX_OWED_BY_LENGTH}
              aria-label={`Name of person ${i + 1}`}
              onChange={(e) => update(i, { name: e.target.value })}
            />
            {(rows.length > 1 || wasOwed) && paidOn(r) === 0 && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                aria-label={`Remove person ${i + 1}`}
              >
                ×
              </button>
            )}
          </div>
          {sources.length > 1 && (
            <select
              value={String(categoryOf(r))}
              onChange={(e) => update(i, { category: e.target.value })}
              aria-label={`Category person ${i + 1} owes you for`}
            >
              {sources.map((id) => (
                <option key={id} value={id}>
                  {nameOf(id)}, {fmt(totalOf(id) / 100)}
                </option>
              ))}
            </select>
          )}
          <div className="owed-quick">
            <div className="money-input small">
              <span aria-hidden="true">$</span>
              <input
                inputMode="decimal"
                placeholder="0.00"
                value={r.amount}
                aria-invalid={roomFor(i) < toCents(r.amount)}
                aria-label={`What person ${i + 1} owes you`}
                onChange={(e) => update(i, { amount: keepAmountChars(e.target.value) })}
              />
            </div>
            <button type="button" className="chip" disabled={roomFor(i) <= 0} onClick={() => setHalf(i)}>
              Half
            </button>
            <button
              type="button"
              className="chip"
              disabled={roomFor(i) <= 0}
              onClick={() => update(i, { amount: centsToText(Math.max(0, roomFor(i))) })}
            >
              {rows.length > 1 ? 'The rest' : 'All of it'}
            </button>
          </div>
          {paidOn(r) > 0 && <p className="muted small">{fmt(paidOn(r) / 100)} paid back so far</p>}
        </fieldset>
      ))}
      <button
        type="button"
        className="secondary"
        disabled={before.filter((p) => !p.owed_by).length + rows.length >= MAX_PARTS}
        onClick={() => setRows((rs) => [...rs, emptyRow])}
      >
        {rows.length ? 'Add another person' : 'Add a person'}
      </button>
      <div className={`split-left${over ? ' over' : problem ? '' : ' done'}`} role="status">
        {problem ?? `Your share: ${fmt((all - owed) / 100)}`}
      </div>
      <ErrorNote error={error} />
      <button className="primary" disabled={problem !== null || saving}>
        {saving ? 'Saving…' : 'Save'}
      </button>
      <button type="button" className="link" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}
