import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { Sheet } from './Sheet.tsx';
import { ErrorNote } from './ErrorNote.tsx';
import { AppImport } from './AppImport.tsx';
import { previewAppImport, previewImport, importTransactions } from '../api/imports.ts';
import { useError } from '../hooks/useError.ts';
import { fmt, plural } from '../utils/format.ts';
import { shortDateWithYear } from '../utils/dates.ts';
import { IMPORT_DATE_ORDERS, MAX_APP_IMPORT_BYTES, MAX_IMPORT_BYTES } from '../constants.ts';
import type {
  AppImportPreview,
  ImportColumnMap,
  ImportDateOrder,
  ImportPreview,
  ImportRowStatus,
} from '../../../shared/types/imports.ts';

// How many rows the sheet lists; the counts cover the whole file.
const SHOWN_ROWS = 30;

const TOO_LARGE = 'That file is too large. Download a shorter date range.';
const TOO_LARGE_FOR_ANY = 'That file is too large. The app can read up to 15 MB.';
const ZIPPED =
  "That's a zip file. Open it first, and pick the file inside. For YNAB, that's the one with Register in its name.";

const STATUS_LABEL: Record<ImportRowStatus, string> = {
  new: 'New',
  duplicate: 'Already there',
  linked: 'From your bank link',
  unreadable: "Couldn't read",
};

export type ImportAccount = { account_id: string; name: string; mask?: string | null };

// Import transactions from a bank file (CSV, OFX or QFX) into one of `accounts`. For CSV the
// server guesses the columns (or uses the ones saved for the account) and you can change them;
// nothing is saved until you press Add. An export from another budgeting app holds every account, so
// AppImport takes over from there.
export function ImportSheet({
  accounts,
  onClose,
  onImported,
}: {
  accounts: ImportAccount[];
  onClose: () => void;
  onImported: (added: number, newCategories: number) => void;
}) {
  const [accountId, setAccountId] = useState(accounts[0]?.account_id ?? '');
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [appPreview, setAppPreview] = useState<AppImportPreview | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [map, setMap] = useState<ImportColumnMap | null>(null);
  const [busy, setBusy] = useState(false);
  // While a file is being added, closing the sheet would hide whether it worked.
  const [adding, setAdding] = useState(false);
  const [error, setError] = useError();

  const load = async (id: string, text: string, columnMap: ImportColumnMap | null) => {
    setBusy(true);
    setError(null);
    try {
      const p = await previewImport(id, text, columnMap);
      setPreview(p);
      setMap(p.columnMap);
    } catch (err) {
      setPreview(null);
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const pickFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const f = input.files?.[0];
    if (!f) return;
    const refuse = (err: unknown) => {
      setError(err);
      // Emptied, so picking the same file again is a change and tries it again.
      input.value = '';
    };
    if (f.size > MAX_APP_IMPORT_BYTES) return refuse(new Error(TOO_LARGE_FOR_ANY));
    const text = await f.text();
    // How every zip starts.
    if (text.startsWith('PK\x03\x04')) return refuse(new Error(ZIPPED));
    setFile(null);
    setPreview(null);
    setAppPreview(null);
    setError(null);
    setBusy(true);
    try {
      const other = await previewAppImport(text, {});
      if (other) {
        setAppPreview(other);
        setFile({ name: f.name, text });
        return;
      }
    } catch (err) {
      return refuse(err);
    } finally {
      setBusy(false);
    }
    if (f.size > MAX_IMPORT_BYTES) return refuse(new Error(TOO_LARGE));
    setFile({ name: f.name, text });
    // A new file starts from the account's saved columns, or a fresh guess.
    await load(accountId, text, null);
  };

  const pickAccount = async (id: string) => {
    setAccountId(id);
    if (file) await load(id, file.text, null);
  };

  const changeMap = (patch: Partial<ImportColumnMap>) => {
    if (!map || !file) return;
    const next = { ...map, ...patch };
    setMap(next);
    load(accountId, file.text, next);
  };

  const add = async () => {
    if (!file || !preview) return;
    setAdding(true);
    try {
      const res = await importTransactions(accountId, file.text, map);
      onImported(res.added, 0);
    } catch (err) {
      setError(err);
    } finally {
      setAdding(false);
    }
  };

  const columns = preview?.headers ?? [];
  const columnSelect = (id: string, label: string, value: number | null, onPick: (v: number) => void) => (
    <>
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value ?? ''} onChange={(e) => onPick(Number(e.target.value))} disabled={busy || adding}>
        {value === null && <option value="">Choose a column</option>}
        {columns.map((h, i) => (
          <option key={i} value={i}>
            {h || `Column ${i + 1}`}
          </option>
        ))}
      </select>
    </>
  );
  const twoColumns = map !== null && map.amount === null;
  const counts = preview?.counts;

  return (
    <Sheet title="Import transactions" onClose={() => !adding && onClose()} closeLabel={appPreview ? 'Cancel' : 'Done'}>
      <div className="form">
        {!appPreview && (
          <>
            <label htmlFor="imp-account">Into</label>
            <select
              id="imp-account"
              value={accountId}
              onChange={(e) => pickAccount(e.target.value)}
              disabled={busy || adding}
            >
              {accounts.map((a) => (
                <option key={a.account_id} value={a.account_id}>
                  {a.name}
                  {a.mask ? ` ••${a.mask}` : ''}
                </option>
              ))}
            </select>
          </>
        )}
        <label htmlFor="imp-file">File from your bank or another app</label>
        <input
          id="imp-file"
          type="file"
          accept=".csv,.tsv,.ofx,.qfx,.txt,text/csv"
          onChange={pickFile}
          disabled={busy || adding}
        />
        {/* A refused second file: said here, not under the open export's long list. */}
        {appPreview && <ErrorNote error={error} />}
        {!appPreview && (
          <p className="muted small">
            CSV, OFX or QFX (Quicken) from your bank's website, or an export from YNAB, Mint or Actual. YNAB's download
            is a zip: open it and pick the file with Register in its name. Rows already in the app are skipped, so it's
            fine if the file overlaps an earlier one.
          </p>
        )}
        {busy && !preview && !appPreview && <p className="muted small">Reading the file…</p>}

        {appPreview && file && (
          <AppImport
            key={file.text}
            text={file.text}
            first={appPreview}
            busy={busy || adding}
            onBusy={setBusy}
            onAdding={setAdding}
            onImported={onImported}
          />
        )}

        {preview?.format === 'csv' && map && (
          <>
            {columnSelect('imp-date', 'Date column', map.date, (v) => changeMap({ date: v }))}
            <label htmlFor="imp-order">Dates are written like</label>
            <select
              id="imp-order"
              value={map.dateOrder}
              onChange={(e) => changeMap({ dateOrder: e.target.value as ImportDateOrder })}
              disabled={busy || adding}
            >
              {IMPORT_DATE_ORDERS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
            {columnSelect('imp-desc', 'Description column', map.description, (v) => changeMap({ description: v }))}
            <label>Amounts are in</label>
            <div className="segmented wide" role="group" aria-label="Amounts are in">
              <button
                type="button"
                className={twoColumns ? '' : 'on'}
                onClick={() => changeMap({ amount: map.amount ?? map.debit ?? 0, debit: null, credit: null })}
                disabled={busy || adding}
              >
                One column
              </button>
              <button
                type="button"
                className={twoColumns ? 'on' : ''}
                onClick={() =>
                  changeMap({
                    amount: null,
                    debit: map.debit ?? map.amount ?? 0,
                    credit: map.credit ?? map.amount ?? 0,
                  })
                }
                disabled={busy || adding}
              >
                Money out and in
              </button>
            </div>
            {twoColumns ? (
              <>
                {columnSelect('imp-debit', 'Money out column', map.debit, (v) => changeMap({ debit: v }))}
                {columnSelect('imp-credit', 'Money in column', map.credit, (v) => changeMap({ credit: v }))}
              </>
            ) : (
              <>
                {columnSelect('imp-amount', 'Amount column', map.amount, (v) => changeMap({ amount: v }))}
                <label>Money you spent shows as</label>
                <div className="segmented wide" role="group" aria-label="Money you spent shows as">
                  <button
                    type="button"
                    className={map.moneyOut === 'negative' ? 'on' : ''}
                    onClick={() => changeMap({ moneyOut: 'negative' })}
                    disabled={busy || adding}
                  >
                    Negative (-12.00)
                  </button>
                  <button
                    type="button"
                    className={map.moneyOut === 'positive' ? 'on' : ''}
                    onClick={() => changeMap({ moneyOut: 'positive' })}
                    disabled={busy || adding}
                  >
                    Positive (12.00)
                  </button>
                </div>
              </>
            )}
            <p className="muted small">Saved for this account, so its next file is ready to go.</p>
          </>
        )}

        {!appPreview && <ErrorNote error={error} />}

        {preview && counts && (
          <>
            <p className="note" role="status">
              {[
                `${counts.new} new`,
                counts.duplicate > 0 && `${counts.duplicate} already there`,
                counts.linked > 0 && `${counts.linked} left to your bank link`,
                counts.unreadable > 0 && `${counts.unreadable} couldn't be read`,
              ]
                .filter(Boolean)
                .join(', ')}
            </p>
            {preview.linkedFrom && (
              <p className="muted small">
                This account is linked, so only days before {shortDateWithYear(preview.linkedFrom)} are added. The link
                brings in the rest.
              </p>
            )}
            <ul className="list">
              {preview.rows.slice(0, SHOWN_ROWS).map((r) => (
                <li key={r.line}>
                  <div className="txn">
                    <div className="txn-main">
                      <span className="txn-name">{r.name}</span>
                      <span className="muted small">
                        {[r.date ? shortDateWithYear(r.date) : `Row ${r.line}`, STATUS_LABEL[r.status]].join(' · ')}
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
            <button className="primary" onClick={add} disabled={busy || adding || counts.new === 0}>
              {counts.new === 0 ? 'Nothing new to add' : `Add ${plural(counts.new, 'transaction')}`}
            </button>
          </>
        )}
      </div>
    </Sheet>
  );
}
