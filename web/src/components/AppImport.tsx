import { useEffect, useRef, useState } from 'react';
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
 * file was recognized with. The sheet holds `busy`, so another file can't be picked meanwhile.
 */
export function AppImport({
  text,
  first,
  busy,
  onBusy,
  onAdding,
  onImported,
}: {
  text: string;
  first: AppImportPreview;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onAdding: (adding: boolean) => void;
  onImported: (added: number, newCategories: number) => void;
}) {
  const [preview, setPreview] = useState(first);
  const [chosen, setChosen] = useState<Record<string, AppCategoryTarget>>({});
  const [error, setError] = useError();
  // Looking again failed, so the choice went back. Said by the accounts, far above the Add button.
  const [lookError, setLookError] = useError();
  const lookResult = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (lookError) lookResult.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [lookError]);
  const mine = useApi<Category[]>(() => api('/categories'), []);

  const accountsOf = (p: AppImportPreview) => p.accounts.map(({ name, accountId }) => ({ name, accountId }));

  // Accounts and dates change which rows are new, so the server looks again. Categories don't.
  const reload = async (choices: AppImportChoices) => {
    onBusy(true);
    setError(null);
    setLookError(null);
    try {
      const next = await previewAppImport(text, choices);
      if (next) setPreview(next);
    } catch (err) {
      setLookError(err);
    } finally {
      onBusy(false);
    }
  };
  const pickAccount = (name: string, accountId: string | null) =>
    reload({
      dateOrder: preview.dateOrder,
      accounts: accountsOf(preview).map((a) => (a.name === name ? { name, accountId } : a)),
    });

  const targetFor = (c: AppImportCategory) => chosen[c.key] ?? c.target;
  const add = async () => {
    onAdding(true);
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
      onImported(res.added, res.newCategories);
    } catch (err) {
      setError(err);
    } finally {
      onAdding(false);
    }
  };

  const { counts } = preview;
  // By what the app suggested, so a line stays put when you change it.
  const needsChoice = preview.categories.filter((c) => c.target === null);
  const leftToApp = preview.categories.filter((c) => c.target?.to === 'auto');
  const unmatched = [...needsChoice, ...leftToApp];
  const matched = preview.categories.filter((c) => !unmatched.includes(c));
  const unchosen = preview.categories.find((c) => !targetFor(c));
  // One tap for a long list: the ones still left to the app become new, or the new ones go back.
  // One you gave to a category of yours stays there.
  const stillAuto = leftToApp.filter((c) => targetFor(c)?.to === 'auto');
  const madeNew = leftToApp.filter((c) => targetFor(c)?.to === 'new');
  const setAll = (list: AppImportCategory[], target: (c: AppImportCategory) => AppCategoryTarget) =>
    setChosen((all) => ({ ...all, ...Object.fromEntries(list.map((c) => [c.key, target(c)])) }));
  const noAccount = preview.accounts.every((a) => a.accountId === null);
  const leftOut = preview.accounts.reduce((sum, a) => (a.accountId === null ? sum + a.transactions : sum), 0);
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
          aria-invalid={target === null}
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
    // Nothing here is saved until Add, so closing the sheet always asks first (data-unsaved). Its
    // buttons aren't submit buttons, or the sheet's own button would press one.
    <form className="app-import" data-unsaved onSubmit={(e) => e.preventDefault()}>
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
      <p className="muted small">
        Is one of yours missing from the choices? Before the rest, close this, add it under "Added by hand" as a bank
        account or a credit card, and pick the file again.
      </p>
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
      <div ref={lookResult} className="save-result">
        {busy && (
          <p className="muted small" role="status">
            Checking…
          </p>
        )}
        <ErrorNote error={lookError} />
      </div>
      <ErrorNote error={mine.error} onRetry={mine.reload} />

      {unmatched.length > 0 && (
        <>
          <h3>Categories with no match ({unmatched.length})</h3>
          <p className="muted small">Left to the app, your auto-rules sort them, and the rest go to Uncategorized.</p>
          {stillAuto.length > 1 ? (
            <button
              type="button"
              className="secondary"
              onClick={() => setAll(stillAuto, (c) => ({ to: 'new', kind: c.kind }))}
              disabled={busy}
            >
              Add these {stillAuto.length} as new categories
            </button>
          ) : (
            stillAuto.length === 0 &&
            madeNew.length > 1 && (
              <button
                type="button"
                className="secondary"
                onClick={() => setAll(madeNew, () => ({ to: 'auto' }))}
                disabled={busy}
              >
                Let the app sort the {madeNew.length} new ones instead
              </button>
            )
          )}
          <ul className="list tight import-picks">{unmatched.map(categoryRow)}</ul>
        </>
      )}
      {matched.length > 0 && (
        <details className="more">
          <summary>Matched to yours ({matched.length})</summary>
          <ul className="list tight import-picks">{matched.map(categoryRow)}</ul>
        </details>
      )}

      <h3>What's in the file</h3>
      <p className="note" role="status">
        {[
          noAccount ? 'No account chosen yet' : `${counts.new} new`,
          counts.duplicate > 0 && `${counts.duplicate} already there`,
          counts.linked > 0 && `${counts.linked} left to your bank link`,
          counts.unreadable > 0 && `${counts.unreadable} couldn't be read`,
          counts.skipped > 0 &&
            `${plural(counts.skipped, 'starting balance or $0 row', 'starting balances or $0 rows')} left out`,
          leftOut > 0 && `${leftOut} in accounts you left out`,
        ]
          .filter(Boolean)
          .join(', ')}
      </p>
      <ul className="list">
        {preview.rows.slice(0, SHOWN_ROWS).map((r) => (
          <li key={r.line}>
            <div className={r.status === 'new' ? 'txn' : 'txn hidden-txn'}>
              <div className="txn-main">
                <span className="txn-name">{r.name}</span>
                <span className="muted small">
                  {[r.date ? shortDateWithYear(r.date) : `Row ${r.line}`, r.account, STATUS_LABEL[r.status]].join(
                    ' · ',
                  )}
                </span>
              </div>
              {r.amount !== null && (
                <span className={r.amount < 0 && r.status === 'new' ? 'amount pos' : 'amount'}>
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
      <p className="muted small">
        There is no Undo for a whole import, so back up first in Settings, under Backups, if it's a big one.
      </p>
      <ErrorNote error={error} />
      <button
        type="button"
        className="primary"
        onClick={add}
        disabled={busy || !mine.data || counts.new === 0 || !!unchosen}
      >
        {busy
          ? 'Working…'
          : noAccount
            ? 'Choose an account first'
            : counts.new === 0
              ? 'Nothing new to add'
              : unchosen
                ? `Choose a category for ${labelOf(unchosen)}`
                : `Add ${plural(counts.new, 'transaction')}`}
      </button>
    </form>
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
