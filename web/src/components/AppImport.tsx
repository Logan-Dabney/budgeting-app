import { useState } from 'react';
import type { ReactNode } from 'react';
import { ErrorNote } from './ErrorNote.tsx';
import { previewAppImport, importAppTransactions } from '../api/imports.ts';
import { api } from '../api/client.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';
import { fmt, plural } from '../utils/format.ts';
import { shortDateWithYear } from '../utils/dates.ts';
import { IMPORT_DATE_ORDERS } from '../constants.ts';
import type { Category } from '../../../shared/types/categories.ts';
import type {
  AppCategoryTarget,
  AppImportCategory,
  AppImportChoices,
  AppImportPreview,
  AppImportRowStatus,
  ImportApp,
  ImportDateOrder,
} from '../../../shared/types/imports.ts';

// How many rows are listed; the counts cover the whole file.
const SHOWN_ROWS = 30;

const APP_NAME: Record<ImportApp, string> = { ynab: 'YNAB', mint: 'Mint', actual: 'Actual' };

const STATUS_LABEL: Record<AppImportRowStatus, string> = {
  new: 'New',
  duplicate: 'Already there',
  linked: 'From your bank link',
  unreadable: "Couldn't read",
  skipped: 'Starting balance or $0',
};

// A category's choice as a select's value, and back.
const valueOf = (t: AppCategoryTarget | null): string =>
  t === null ? '' : t.to === 'category' ? String(t.categoryId) : t.to === 'new' ? `new-${t.kind}` : t.to;
const targetOf = (value: string): AppCategoryTarget => {
  if (value === 'auto' || value === 'hidden') return { to: value };
  if (value === 'new-income') return { to: 'new', kind: 'income' };
  if (value === 'new-transfer') return { to: 'new', kind: 'transfer' };
  if (value === 'new-expense') return { to: 'new', kind: 'expense' };
  return { to: 'category', categoryId: Number(value) };
};

/**
 * Another budgeting app's export, inside the import sheet: where each of its accounts and
 * categories goes, what that would add, and the button that adds it. `first` is the preview the
 * file was recognized with.
 */
export function AppImport({
  text,
  first,
  onImported,
}: {
  text: string;
  first: AppImportPreview;
  onImported: (added: number) => void;
}) {
  const [preview, setPreview] = useState(first);
  const [chosen, setChosen] = useState<Record<string, AppCategoryTarget>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useError();
  const mine = useApi<Category[]>(() => api('/categories'), []);

  const accountsOf = (p: AppImportPreview) => p.accounts.map(({ name, accountId }) => ({ name, accountId }));

  // Accounts and dates change which rows are new, so the server looks again. Categories don't.
  const reload = async (choices: AppImportChoices) => {
    setBusy(true);
    setError(null);
    try {
      const next = await previewAppImport(text, choices);
      if (next) setPreview(next);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const pickAccount = (name: string, accountId: string | null) =>
    reload({
      dateOrder: preview.dateOrder,
      accounts: accountsOf(preview).map((a) => (a.name === name ? { name, accountId } : a)),
    });

  const targetFor = (c: AppImportCategory) => chosen[c.key] ?? c.target;
  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await importAppTransactions(text, {
        dateOrder: preview.dateOrder,
        accounts: accountsOf(preview),
        categories: preview.categories.flatMap((c) => {
          const target = targetFor(c);
          return target ? [{ key: c.key, target }] : [];
        }),
      });
      onImported(res.added);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const { counts } = preview;
  // By what the app suggested, so a line stays put when you change it.
  const unmatched = preview.categories.filter((c) => c.target === null || c.target.to === 'auto');
  const matched = preview.categories.filter((c) => !unmatched.includes(c));
  const unchosen = preview.categories.filter((c) => !targetFor(c)).length;
  // The name alone when it is the only one with it.
  const labelOf = (c: AppImportCategory) =>
    c.group && preview.categories.some((o) => o !== c && o.name === c.name) ? `${c.group}: ${c.name}` : c.name;

  const categoryRow = (c: AppImportCategory) => {
    const id = `imp-cat-${preview.categories.indexOf(c)}`;
    const target = targetFor(c);
    return (
      <PickRow key={c.key} id={id} name={labelOf(c)} count={c.transactions}>
        <select
          id={id}
          value={valueOf(target)}
          onChange={(e) => setChosen((all) => ({ ...all, [c.key]: targetOf(e.target.value) }))}
          disabled={busy || !mine.data}
        >
          {target === null && <option value="">Choose a category</option>}
          {!c.transfer && <option value="auto">Let the app sort it</option>}
          {c.target?.to === 'hidden' && <option value="hidden">Import as hidden</option>}
          <optgroup label="Add it as a new category">
            {c.transfer ? (
              <option value="new-transfer">New, for transfers</option>
            ) : (
              // What the money in it looks like goes first.
              (c.kind === 'income' ? ['income', 'expense'] : ['expense', 'income']).map((kind) => (
                <option key={kind} value={`new-${kind}`}>
                  {kind === 'income' ? 'New, for income' : 'New, for spending'}
                </option>
              ))
            )}
          </optgroup>
          <optgroup label="Your categories">
            {mine.data?.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </optgroup>
        </select>
      </PickRow>
    );
  };

  return (
    <>
      <p className="note">
        This is an export from {APP_NAME[preview.app]}. Check where its accounts and categories go. Nothing is saved
        until you press Add.
      </p>

      {preview.app !== 'actual' && (
        <>
          <label htmlFor="imp-app-order">Dates are written like</label>
          <select
            id="imp-app-order"
            value={preview.dateOrder}
            onChange={(e) => reload({ dateOrder: e.target.value as ImportDateOrder, accounts: accountsOf(preview) })}
            disabled={busy}
          >
            {IMPORT_DATE_ORDERS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </>
      )}

      <h3>Accounts</h3>
      <ul className="list tight import-picks">
        {preview.accounts.map((a, i) => (
          <PickRow
            key={a.name}
            id={`imp-acct-${i}`}
            name={a.name || 'No account name'}
            count={a.transactions}
            note={
              a.linkedFrom ? `Only days before ${shortDateWithYear(a.linkedFrom)}: your bank link has the rest` : null
            }
          >
            <select
              id={`imp-acct-${i}`}
              value={a.accountId ?? ''}
              onChange={(e) => pickAccount(a.name, e.target.value || null)}
              disabled={busy}
            >
              <option value="">Leave out</option>
              {preview.into.map((m) => (
                <option key={m.accountId} value={m.accountId} disabled={m.needsSync}>
                  {m.name}
                  {m.mask ? ` ••${m.mask}` : ''}
                  {m.needsSync ? ' (sync it first)' : ''}
                </option>
              ))}
            </select>
          </PickRow>
        ))}
      </ul>
      <p className="muted small">
        One missing here? Close this, add it under "Added by hand" as a bank account or a credit card, and pick the file
        again.
      </p>

      {unmatched.length > 0 && (
        <>
          <h3>Categories with no match ({unmatched.length})</h3>
          <p className="muted small">Left to the app, your auto-rules sort them, and the rest go to Uncategorized.</p>
          <ul className="list tight import-picks">{unmatched.map(categoryRow)}</ul>
        </>
      )}
      {matched.length > 0 && (
        <>
          <h3>Matched to yours ({matched.length})</h3>
          <ul className="list tight import-picks">{matched.map(categoryRow)}</ul>
        </>
      )}

      <h3>What will be added</h3>
      <p className="note" role="status">
        {[
          `${counts.new} new`,
          counts.duplicate > 0 && `${counts.duplicate} already there`,
          counts.linked > 0 && `${counts.linked} left to your bank link`,
          counts.unreadable > 0 && `${counts.unreadable} couldn't be read`,
          counts.skipped > 0 &&
            `${plural(counts.skipped, 'starting balance or $0 row', 'starting balances or $0 rows')} left out`,
        ]
          .filter(Boolean)
          .join(', ')}
      </p>
      <ul className="list">
        {preview.rows.slice(0, SHOWN_ROWS).map((r) => (
          <li key={r.line}>
            <div className="txn">
              <div className="txn-main">
                <span className="txn-name">{r.name}</span>
                <span className="muted small">
                  {[r.date ? shortDateWithYear(r.date) : `Row ${r.line}`, r.account, STATUS_LABEL[r.status]].join(
                    ' · ',
                  )}
                </span>
              </div>
              {r.amount !== null && (
                <span className={r.amount < 0 ? 'amount pos' : 'amount'}>
                  {r.amount < 0 ? `+${fmt(-r.amount)}` : fmt(r.amount)}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
      {preview.rows.length > SHOWN_ROWS && (
        <p className="muted small">The first {SHOWN_ROWS} rows are shown; the counts cover the whole file.</p>
      )}
      <ErrorNote error={error || mine.error} />
      <button className="primary" onClick={add} disabled={busy || counts.new === 0 || unchosen > 0}>
        {busy
          ? 'Working…'
          : counts.new === 0
            ? 'Nothing new to add'
            : unchosen > 0
              ? 'Choose a category for each first'
              : `Add ${plural(counts.new, 'transaction')}`}
      </button>
    </>
  );
}

// One line of the file's accounts or categories: its name and how many transactions, then the choice.
function PickRow({
  id,
  name,
  count,
  note = null,
  children,
}: {
  id: string;
  name: string;
  count: number;
  note?: string | null;
  children: ReactNode;
}) {
  return (
    <li>
      <label htmlFor={id}>
        {name} <span className="muted small">{plural(count, 'transaction')}</span>
      </label>
      {children}
      {note && <span className="muted small">{note}</span>}
    </li>
  );
}
