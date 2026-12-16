import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { Category, CategoryKind } from '../../../shared/types/categories.ts';
import type { FundPlan } from '../../../shared/types/funds.ts';
import type { Health, ServerInfo } from '../../../shared/types/server.ts';
import { pushSupport, currentSubscription, enablePush, disablePush } from '../api/push.ts';
import { api, ApiError, faceIdOnThisDevice, setFaceIdOnThisDevice } from '../api/client.ts';
import { Header } from '../components/Header.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { Section } from '../components/Section.tsx';
import { faceIdCancelled, faceIdSupported, setUpFaceId } from '../api/faceid.ts';
import { FaceIdGlyph } from '../components/FaceIdGlyph.tsx';
import { FundSelect } from '../components/FundSelect.tsx';
import { dayLabel, localToday, shortDateFromTimestamp } from '../utils/dates.ts';
import { shareOrSaveFile } from '../utils/files.ts';
import { fetchFile } from '../api/files.ts';
import { fmt, fmt0, isAmountText, keepAmountChars } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';
import { useSave } from '../hooks/useSave.ts';

const KINDS: Record<CategoryKind, string> = { expense: 'Spending', income: 'Income', transfer: 'Ignored (transfers)' };

// Where the code and release notes live.
const REPO_URL = 'https://github.com/Logan-Dabney/budgeting-app';

// GET /api/settings: the parts these cards change.
interface AppSettings {
  emergencyFundMonths: number;
  investShare: number;
  debtMinRate: number;
  debtShare: number;
  budgetAlertPercent: number;
  largeChargeAmount: number;
  lowBalanceAmount: number | null;
  refundAlertAmount: number;
  budgetAlertsEnabled: boolean;
  largeAlertsEnabled: boolean;
  priceAlertsEnabled: boolean;
  lowBalanceAlertsEnabled: boolean;
  subscriptionAlertsEnabled: boolean;
  refundAlertsEnabled: boolean;
  digestHour: number;
  digestEnabled: boolean;
  reportEnabled: boolean | null;
  reportHour: number | null;
}

// The on/off setting of each alert kind, in the order the Alerts card lists them.
type AlertSwitch =
  | 'budgetAlertsEnabled'
  | 'largeAlertsEnabled'
  | 'priceAlertsEnabled'
  | 'lowBalanceAlertsEnabled'
  | 'subscriptionAlertsEnabled'
  | 'refundAlertsEnabled';

// An auto-rule, as GET /api/rules sends it.
interface Rule {
  id: number;
  pattern: string;
  // null for a fund-only rule, which leaves the category alone.
  category_id: number | null;
  category: string | null;
  min_amount: number | null;
  max_amount: number | null;
  fund_id: number | null;
  starts_on: string | null;
  matches: number;
}

export default function Settings({
  onSignOut,
  info,
}: {
  onSignOut: () => void;
  info: Partial<Health & ServerInfo> | null;
}) {
  const cats = useApi<Category[]>(() => api('/categories'), []);
  const rules = useApi<Rule[]>(() => api('/rules'), []);
  const settings = useApi<AppSettings>(() => api('/settings'), []);
  const [editCat, setEditCat] = useState<Partial<Category> | null>(null);
  const [error, setError] = useError();

  // Throws on failure: the card that saved shows the result beside its Save button.
  const saveSettings = async (body: Partial<AppSettings>) => {
    await api('/settings', { method: 'PUT', body });
    await settings.reload();
  };

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <>
      <Header title="Settings" />
      <ErrorNote error={editCat ? null : error} />

      <FaceIdCard />

      <BackupsCard />

      <ExportCard />

      <Notifications settings={settings.data} onSave={saveSettings} />

      <Section
        id="settings.categories"
        title="Categories"
        defaultOpen={false}
        summary={cats.data ? String(cats.data.length) : null}
        action={
          <button className="link" onClick={() => setEditCat({ kind: 'expense', monthly_budget: 0 })}>
            Add
          </button>
        }
      >
        <ul className="list tight">
          {cats.data?.map((c) => (
            <li key={c.id}>
              <button className="acct as-button" onClick={() => setEditCat(c)}>
                <div>
                  <span>{c.name}</span>
                  <span className="muted small">{KINDS[c.kind]}</span>
                </div>
                {c.kind === 'expense' && (
                  <span className="muted">{c.monthly_budget ? `${fmt0(c.monthly_budget)}/mo` : 'No budget'}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </Section>

      <RulesCard rules={rules} categories={cats.data} />

      {settings.data && <Preferences value={settings.data} onSave={saveSettings} />}

      <section className="actions">
        <button className="secondary" onClick={onSignOut}>
          Lock the app
        </button>
      </section>

      <p className="muted small about">
        {info?.version ? `Version ${info.version}` : 'Version unknown'}
        {info?.demo ? ' · demo mode' : ''}
        {' · '}
        <a href={`${REPO_URL}/releases`} target="_blank" rel="noreferrer">
          What's new
        </a>
      </p>

      {editCat && (
        <CategorySheet
          category={editCat}
          error={error}
          onClose={() => {
            setError(null);
            setEditCat(null);
          }}
          onSave={(body) =>
            run(async () => {
              await api(editCat.id ? `/categories/${editCat.id}` : '/categories', {
                method: editCat.id ? 'PUT' : 'POST',
                body,
              });
              setEditCat(null);
              await cats.reload();
            })
          }
          onDelete={
            editCat.id && editCat.name !== 'Uncategorized'
              ? () =>
                  run(async () => {
                    if (!window.confirm(`Delete ${editCat.name}? Its transactions will be sorted again automatically.`))
                      return;
                    await api(`/categories/${editCat.id}`, { method: 'DELETE' });
                    setEditCat(null);
                    await Promise.all([cats.reload(), rules.reload()]);
                  })
              : null
          }
        />
      )}
    </>
  );
}

function CategorySheet({
  category,
  onClose,
  onSave,
  onDelete,
  error,
}: {
  category: Partial<Category>;
  onClose: () => void;
  onSave: (body: { name: string; kind: CategoryKind; monthly_budget: number }) => Promise<void>;
  onDelete: (() => void) | null;
  // A failed save or delete, shown in the sheet where you are.
  error: Error | null;
}) {
  const [name, setName] = useState(category.name || '');
  const [kind, setKind] = useState(category.kind || 'expense');
  const [budget, setBudget] = useState(String(category.monthly_budget || ''));
  const [saving, setSaving] = useState(false);
  // Empty means no budget; mistyped ('4.5.0') would save $0, so it can't be saved.
  const invalid = kind === 'expense' && budget !== '' && !isAmountText(budget);
  return (
    <Sheet title={category.id ? 'Edit category' : 'New category'} onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          setSaving(true);
          onSave({ name, kind, monthly_budget: Number(budget) || 0 }).finally(() => setSaving(false));
        }}
      >
        <label htmlFor="cat-name">Name</label>
        <input id="cat-name" value={name} onChange={(e) => setName(e.target.value)} required />
        <label htmlFor="cat-kind">Counts as</label>
        <select id="cat-kind" value={kind} onChange={(e) => setKind(e.target.value as CategoryKind)}>
          {Object.entries(KINDS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        {kind === 'expense' && (
          <>
            <label htmlFor="cat-budget">Monthly budget</label>
            <div className="money-input">
              <span>$</span>
              <input
                id="cat-budget"
                inputMode="decimal"
                value={budget}
                onChange={(e) => setBudget(keepAmountChars(e.target.value))}
              />
            </div>
          </>
        )}
        {invalid && <p className="field-error">Enter an amount like 450 or 12.50.</p>}
        <ErrorNote error={error} />
        <button className="primary" disabled={saving || invalid}>
          Save
        </button>
        {onDelete && (
          <button type="button" className="secondary danger" onClick={onDelete}>
            Delete category
          </button>
        )}
      </form>
    </Sheet>
  );
}

function Preferences({ value, onSave }: { value: AppSettings; onSave: (body: Partial<AppSettings>) => Promise<void> }) {
  const result = useSave();
  const [months, setMonths] = useState(String(value.emergencyFundMonths));
  const [invest, setInvest] = useState(String(Math.round(value.investShare * 100)));
  const [debtRate, setDebtRate] = useState(String(value.debtMinRate));
  const [debtShare, setDebtShare] = useState(String(Math.round(value.debtShare * 100)));
  return (
    <Section id="settings.leftover" title="Leftover money" defaultOpen={false}>
      <form
        className="form"
        onChange={result.reset}
        onSubmit={(e) => {
          e.preventDefault();
          result.save(() =>
            onSave({
              emergencyFundMonths: Number(months),
              investShare: Number(invest) / 100,
              debtMinRate: Number(debtRate),
              debtShare: Number(debtShare) / 100,
            }),
          );
        }}
      >
        <label htmlFor="pref-months">Emergency fund size (months of spending)</label>
        <input id="pref-months" inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} />
        <label htmlFor="pref-debt-rate">Suggest paying extra on debt with an APR of at least (%)</label>
        <input id="pref-debt-rate" inputMode="decimal" value={debtRate} onChange={(e) => setDebtRate(e.target.value)} />
        <label htmlFor="pref-debt-share">Put at most this share of what's left toward that debt (%)</label>
        <input
          id="pref-debt-share"
          inputMode="numeric"
          value={debtShare}
          onChange={(e) => setDebtShare(e.target.value)}
        />
        <label htmlFor="pref-invest">Of what's left at the end, invest this share (%)</label>
        <input id="pref-invest" inputMode="numeric" value={invest} onChange={(e) => setInvest(e.target.value)} />
        <p className="muted small">The rest goes to savings, or to a goal without a date if you have one.</p>
        <SaveButton {...result} />
      </form>
    </Section>
  );
}

// A card's Save button, with its result right under it, scrolled into view so the floating
// tab bar doesn't cover it.
function SaveButton({ saving, saved, error }: { saving: boolean; saved: boolean; error: Error | null }) {
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (saved || error) result.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [saved, error]);
  return (
    <>
      <button className="secondary" disabled={saving}>
        {saving ? 'Saving…' : 'Save'}
      </button>
      <div ref={result} className="save-result">
        {saved && (
          <p className="note" role="status">
            Saved.
          </p>
        )}
        <ErrorNote error={error} />
      </div>
    </>
  );
}

function Notifications({
  settings,
  onSave,
}: {
  settings: AppSettings | null;
  onSave: (body: Partial<AppSettings>) => Promise<void>;
}) {
  const result = useSave();
  const support = pushSupport();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useError();
  const [percent, setPercent] = useState('');
  const [large, setLarge] = useState('');
  const [lowBal, setLowBal] = useState('');
  const [refund, setRefund] = useState('');
  const [kinds, setKinds] = useState<Record<AlertSwitch, boolean>>({
    budgetAlertsEnabled: true,
    largeAlertsEnabled: true,
    priceAlertsEnabled: true,
    lowBalanceAlertsEnabled: true,
    subscriptionAlertsEnabled: true,
    refundAlertsEnabled: true,
  });
  const [hour, setHour] = useState('18');
  const [digest, setDigest] = useState(true);
  const [report, setReport] = useState(true);
  const [reportHour, setReportHour] = useState('9');

  useEffect(() => {
    if (support.supported)
      currentSubscription()
        .then((s) => setOn(Boolean(s)))
        .catch(() => {});
  }, [support.supported]);
  useEffect(() => {
    if (!settings) return;
    setPercent(String(settings.budgetAlertPercent));
    setLarge(String(settings.largeChargeAmount));
    setLowBal(String(settings.lowBalanceAmount ?? 100));
    setRefund(String(settings.refundAlertAmount));
    setKinds({
      budgetAlertsEnabled: settings.budgetAlertsEnabled,
      largeAlertsEnabled: settings.largeAlertsEnabled,
      priceAlertsEnabled: settings.priceAlertsEnabled,
      lowBalanceAlertsEnabled: settings.lowBalanceAlertsEnabled,
      subscriptionAlertsEnabled: settings.subscriptionAlertsEnabled,
      refundAlertsEnabled: settings.refundAlertsEnabled,
    });
    setHour(String(settings.digestHour));
    setDigest(settings.digestEnabled);
    setReport(settings.reportEnabled ?? true);
    setReportHour(String(settings.reportHour ?? 9));
  }, [settings]);

  const switchKind = (key: AlertSwitch) => (e: ChangeEvent<HTMLInputElement>) =>
    setKinds((k) => ({ ...k, [key]: e.target.checked }));

  const toggle = async () => {
    setBusy(true);
    setError(null);
    setMessage('');
    try {
      if (on) {
        await disablePush();
        setOn(false);
      } else {
        await enablePush();
        setOn(true);
        setMessage('Notifications are on.');
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setError(null);
    try {
      const r = await api('/push/test', { method: 'POST' });
      setMessage(r.sent ? 'Test sent.' : 'No phone is signed up yet.');
    } catch (err) {
      setError(err);
    }
  };

  return (
    <Section
      id="settings.notifications"
      title="Alerts"
      defaultOpen={false}
      summary={support.supported ? (on ? 'On' : 'Off') : null}
    >
      {!support.supported ? (
        <p className="muted small">{support.reason}</p>
      ) : (
        <div className="form">
          <p className="muted small">
            Alerts show in the bell. Turn on notifications to get the ones you pick below on this phone too.
          </p>
          <button className={on ? 'secondary' : 'primary'} onClick={toggle} disabled={busy}>
            {busy ? 'One moment…' : on ? 'Turn off on this phone' : 'Turn on notifications'}
          </button>
          {on && (
            <button className="secondary" onClick={test}>
              Send a test
            </button>
          )}
        </div>
      )}
      {message && (
        <p className="note" role="status">
          {message}
        </p>
      )}
      <ErrorNote error={error} />
      {settings && (
        <form
          className="form"
          onChange={result.reset}
          onSubmit={(e) => {
            e.preventDefault();
            result.save(() =>
              onSave({
                budgetAlertPercent: Number(percent),
                largeChargeAmount: Number(large),
                lowBalanceAmount: Number(lowBal),
                refundAlertAmount: Number(refund),
                ...kinds,
                digestHour: Number(hour),
                digestEnabled: digest,
                reportEnabled: report,
                reportHour: Number(reportHour),
              }),
            );
          }}
        >
          <label className="check">
            <input type="checkbox" checked={kinds.budgetAlertsEnabled} onChange={switchKind('budgetAlertsEnabled')} />
            Category near its budget
          </label>
          {kinds.budgetAlertsEnabled && (
            <>
              <label htmlFor="n-percent">When it reaches (% of budget)</label>
              <input id="n-percent" inputMode="numeric" value={percent} onChange={(e) => setPercent(e.target.value)} />
            </>
          )}
          <label className="check">
            <input type="checkbox" checked={kinds.largeAlertsEnabled} onChange={switchKind('largeAlertsEnabled')} />
            Large charges
          </label>
          {kinds.largeAlertsEnabled && (
            <>
              <label htmlFor="n-large">Any charge over</label>
              <div className="money-input">
                <span>$</span>
                <input id="n-large" inputMode="numeric" value={large} onChange={(e) => setLarge(e.target.value)} />
              </div>
            </>
          )}
          <label className="check">
            <input type="checkbox" checked={kinds.priceAlertsEnabled} onChange={switchKind('priceAlertsEnabled')} />A
            bill or subscription went up
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={kinds.lowBalanceAlertsEnabled}
              onChange={switchKind('lowBalanceAlertsEnabled')}
            />
            Checking may run low
          </label>
          {kinds.lowBalanceAlertsEnabled && (
            <>
              <label htmlFor="n-lowbal">In the next two weeks, below</label>
              <div className="money-input">
                <span>$</span>
                <input id="n-lowbal" inputMode="numeric" value={lowBal} onChange={(e) => setLowBal(e.target.value)} />
              </div>
            </>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={kinds.subscriptionAlertsEnabled}
              onChange={switchKind('subscriptionAlertsEnabled')}
            />
            New subscription found
          </label>
          <label className="check">
            <input type="checkbox" checked={kinds.refundAlertsEnabled} onChange={switchKind('refundAlertsEnabled')} />
            Refund posted
          </label>
          {kinds.refundAlertsEnabled && (
            <>
              <label htmlFor="n-refund">Of at least</label>
              <div className="money-input">
                <span>$</span>
                <input id="n-refund" inputMode="numeric" value={refund} onChange={(e) => setRefund(e.target.value)} />
              </div>
            </>
          )}
          <label className="check">
            <input type="checkbox" checked={digest} onChange={(e) => setDigest(e.target.checked)} />
            Sunday summary of my week
          </label>
          {digest && (
            <>
              <label htmlFor="n-hour">Send it at</label>
              <select id="n-hour" value={hour} onChange={(e) => setHour(e.target.value)}>
                {[8, 9, 10, 12, 15, 17, 18, 19, 20, 21].map((h) => (
                  <option key={h} value={h}>
                    {h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`}
                  </option>
                ))}
              </select>
            </>
          )}
          <label className="check">
            <input type="checkbox" checked={report} onChange={(e) => setReport(e.target.checked)} />
            Monthly report on the 1st
          </label>
          {report && (
            <>
              <label htmlFor="n-report-hour">Send it at</label>
              <select id="n-report-hour" value={reportHour} onChange={(e) => setReportHour(e.target.value)}>
                {[7, 8, 9, 10, 12, 15, 18].map((h) => (
                  <option key={h} value={h}>
                    {h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`}
                  </option>
                ))}
              </select>
            </>
          )}
          <SaveButton {...result} />
        </form>
      )}
    </Section>
  );
}

// SQLite's datetime('now') is UTC without a zone marker.

// Nightly encrypted backups to a folder off the server.
const whenText = (iso: string) => {
  const d = new Date(iso);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (days === 0) return `today, ${time}`;
  if (days === 1) return `yesterday, ${time}`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + `, ${time}`;
};
const sizeText = (b: number) =>
  b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
const hourText = (h: number) => (h === 0 ? '12 AM' : h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`);

function BackupsCard() {
  const status = useApi(() => api('/backup'), []);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useError();
  const s = status.data;

  const now = async () => {
    setBusy(true);
    setError(null);
    setMessage('');
    try {
      await api('/backup', { method: 'POST' });
      setMessage('Backed up.');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
      await status.reload();
    }
  };

  const summary = !s ? null : !s.enabled ? 'Off' : s.stale ? 'Stopped' : s.lastSuccess ? 'On' : 'Waiting';
  return (
    <Section id="settings.backups" title="Backups" defaultOpen={false} summary={summary}>
      <ErrorNote error={status.error} />
      {s && !s.enabled && (
        <p className="note warn">
          Backups are off: {s.problem}. The README's "Automatic backups" section shows how to turn them on.
        </p>
      )}
      {s?.enabled && (
        <div className="form">
          {s.stale && (
            <p className="note warn">
              No backup since {s.lastSuccess ? whenText(s.lastSuccess) : 'they were turned on'}.
              {s.lastError ? ` ${s.lastError}` : ''}
            </p>
          )}
          <p className="small">
            {s.lastSuccess ? (
              <>
                Last backup <strong>{whenText(s.lastSuccess)}</strong>
                {s.lastSize ? ` (${sizeText(s.lastSize)})` : ''}.
              </>
            ) : (
              'No backup yet.'
            )}{' '}
            {s.count} kept{s.totalSize ? `, ${sizeText(s.totalSize)} in all` : ''}.
          </p>
          {!s.stale && s.lastError && s.lastAttempt && s.lastAttempt !== s.lastSuccess && (
            <p className="note warn">The last try failed: {s.lastError}</p>
          )}
          <p className="muted small">
            Every night around {hourText(s.hour)}, an encrypted copy of everything (receipt photos included) goes to
            your backup folder. It keeps one a day for {s.keepDaily} days and one a month for {s.keepMonthly} months.
            Your passcode, ENCRYPTION_KEY and BACKUP_PASSPHRASE are not in it: keep server\.env's values in your
            password manager.
          </p>
          <button className="secondary" onClick={now} disabled={busy}>
            {busy ? 'Backing up…' : 'Back up now'}
          </button>
        </div>
      )}
      {message && (
        <p className="note" role="status">
          {message}
        </p>
      )}
      <ErrorNote error={error} />
    </Section>
  );
}

// Taking your data out: transactions as a spreadsheet, or everything as one JSON file.
function ExportCard() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState<'csv' | 'json' | null>(null);
  const [error, setError] = useError();

  const download = async (kind: 'csv' | 'json') => {
    setBusy(kind);
    setError(null);
    try {
      if (kind === 'csv') {
        const query = new URLSearchParams({ from, to }).toString();
        const name = `transactions-${from || 'start'}-to-${to || localToday()}.csv`;
        await shareOrSaveFile(await fetchFile(`/export/transactions.csv?${query}`, name, 'text/csv'), 'Transactions');
      } else {
        const name = `budget-export-${localToday()}.json`;
        await shareOrSaveFile(await fetchFile('/export/all.json', name, 'application/json'), 'Budget export');
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section id="settings.export" title="Export" defaultOpen={false}>
      <div className="form">
        <p className="muted small">
          Transactions as a spreadsheet (CSV) for the dates you pick; leave a date empty for no limit. Amounts are as
          your bank sends them: money out is positive.
        </p>
        <label htmlFor="export-from">From</label>
        <input
          id="export-from"
          type="date"
          value={from}
          max={to || undefined}
          onChange={(e) => setFrom(e.target.value)}
        />
        <label htmlFor="export-to">To</label>
        <input id="export-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        <button className="secondary" onClick={() => download('csv')} disabled={busy !== null}>
          {busy === 'csv' ? 'Making file…' : 'Export transactions (CSV)'}
        </button>
        <p className="muted small">
          Everything as one JSON file you can read without the app: accounts, transactions, splits, notes, categories,
          rules, budgets, funds, goals, net worth history and your settings. No bank access tokens, keys, Face ID or
          receipt photos.
        </p>
        <button className="secondary" onClick={() => download('json')} disabled={busy !== null}>
          {busy === 'json' ? 'Making file…' : 'Export everything (JSON)'}
        </button>
      </div>
      <ErrorNote error={error} />
    </Section>
  );
}

// Face ID lock: a passkey on this phone unlocks the app instead of the passcode.
function FaceIdCard() {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [on, setOn] = useState(faceIdOnThisDevice);
  const keys = useApi(() => api('/passkeys'), []);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useError();
  const [passcode, setPasscode] = useState('');

  useEffect(() => {
    faceIdSupported().then(setSupported);
  }, []);

  const turnOn = async () => {
    setBusy(true);
    setError(null);
    setMessage('');
    try {
      await setUpFaceId(passcode);
      setPasscode('');
      setOn(true);
      setMessage("Face ID is on. You'll use it whenever you open the app.");
      await keys.reload();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setError(new Error("That passcode didn't work."));
      else if (!faceIdCancelled(err)) setError(err);
    } finally {
      setBusy(false);
    }
  };
  const turnOff = () => {
    setFaceIdOnThisDevice(false);
    setOn(false);
    setMessage(
      "Face ID is off on this phone. Next time you open the app, enter your passcode once and it'll be remembered.",
    );
  };
  const remove = async (key: { id: string; name: string }) => {
    if (!window.confirm(`Remove the Face ID key for ${key.name}? That device will need the passcode.`)) return;
    setError(null);
    try {
      await api(`/passkeys/${encodeURIComponent(key.id)}`, { method: 'DELETE' });
      await keys.reload();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <Section id="settings.faceid" title="Face ID" defaultOpen={false} summary={on ? 'On' : 'Off'}>
      {supported === false && !on ? (
        <p className="muted small">
          This browser can't use Face ID. Open the app from your home screen on your iPhone to turn it on.
        </p>
      ) : (
        <div className="form">
          <p className="muted small">
            {on
              ? 'The app asks for Face ID when you open it and after a minute away. Your passcode still works if Face ID fails.'
              : "Unlock the app with Face ID instead of staying signed in on this phone. It's asked for each time you open the app. Enter your passcode to turn it on."}
          </p>
          {on ? (
            <button className="secondary" onClick={turnOff}>
              Turn off on this phone
            </button>
          ) : (
            <>
              <label htmlFor="faceid-passcode">Passcode</label>
              <input
                id="faceid-passcode"
                type="password"
                autoComplete="current-password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
              />
              <button
                className="primary faceid-button"
                onClick={turnOn}
                disabled={busy || supported === null || !passcode}
              >
                <FaceIdGlyph />
                {busy ? 'One moment…' : 'Turn on Face ID'}
              </button>
            </>
          )}
        </div>
      )}
      {message && (
        <p className="note" role="status">
          {message}
        </p>
      )}
      <ErrorNote error={error} />
      {keys.data?.length > 0 && (
        <>
          <p className="muted small">Devices that can unlock the app</p>
          <ul className="list tight">
            {keys.data.map((k: { id: string; name: string; created_at: string; last_used_at: string | null }) => (
              <li key={k.id}>
                <div className="acct">
                  <div>
                    <span>{k.name}</span>
                    <span className="muted small">
                      Added {shortDateFromTimestamp(k.created_at)}
                      {k.last_used_at ? `, last used ${shortDateFromTimestamp(k.last_used_at)}` : ''}
                    </span>
                  </div>
                  <button className="link danger" onClick={() => remove(k)}>
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}

// Rules sort new transactions automatically: "if it mentions X, it's category Y".
function RulesCard({
  rules,
  categories,
}: {
  rules: { data: Rule[] | null; error: Error | null; reload: () => Promise<void> };
  categories: Category[] | null;
}) {
  const suggestions = useApi(() => api('/rules/suggestions'), []);
  const funds = useApi<FundPlan>(() => api('/funds'), []);
  const fundName = (id: number) => {
    for (const f of funds.data?.funds ?? []) {
      if (f.id === id) return f.name;
      // getFundPlan gives every top-level fund its groups.
      const g = (f.groups ?? []).find((x) => x.id === id);
      if (g) return `${f.name} › ${g.name}`;
    }
    return null;
  };
  const [editing, setEditing] = useState<Partial<Rule> | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useError();

  const after = async (res: { recategorized?: number } | undefined, verb: string) => {
    setEditing(null);
    setMessage(
      `Rule ${verb}.${res?.recategorized ? ` ${res.recategorized} transaction${res.recategorized === 1 ? '' : 's'} re-sorted.` : ''}`,
    );
    setError(null);
    await Promise.all([rules.reload(), suggestions.reload()]);
  };
  const add = async (pattern: string, categoryId: number) => {
    setError(null);
    try {
      await after(await api('/rules', { method: 'POST', body: { pattern, category_id: categoryId } }), 'added');
    } catch (err) {
      setError(err);
    }
  };

  return (
    <>
      <Section
        id="settings.rules"
        title="Auto-rules"
        defaultOpen={false}
        summary={
          suggestions.data?.length ? `${suggestions.data.length} new` : rules.data ? String(rules.data.length) : null
        }
        action={
          <button className="link" onClick={() => setEditing({})}>
            Add
          </button>
        }
      >
        <p className="muted small">
          Transactions that mention a rule’s words (and fit its amount range, if it has one) go to its category
          automatically, and its sinking fund pays for them. A rule can pick only a fund and leave the category alone.
          Changing a category or fund with “Always…” checked adds one for you.
        </p>
        {message && (
          <p className="note" role="status">
            {message}
          </p>
        )}
        <ErrorNote error={error || rules.error} />

        {suggestions.data?.length > 0 && (
          <div className="flags">
            <h3>Suggested</h3>
            <ul className="list tight">
              {suggestions.data.map((s: { pattern: string; category_id: number; category: string; count: number }) => (
                <li key={`${s.pattern}-${s.category_id}`} className="acct">
                  <div>
                    <span>
                      “{s.pattern}” → {s.category}
                    </span>
                    <span className="muted small">You moved {s.count} of these by hand</span>
                  </div>
                  <button className="link" onClick={() => add(s.pattern, s.category_id)}>
                    Make a rule
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <ul className="list tight">
          {rules.data?.map((r) => (
            <li key={r.id}>
              <button className="acct as-button" onClick={() => setEditing(r)}>
                <div>
                  <span>
                    “{r.pattern}”
                    {(r.min_amount != null || r.max_amount != null) && (
                      <span className="muted"> · {amountRange(r.min_amount, r.max_amount)}</span>
                    )}
                  </span>
                  <span className="muted small">
                    {r.category ? `→ ${r.category}` : 'Category left as is'}
                    {r.fund_id && fundName(r.fund_id) ? ` · 🪣 ${fundName(r.fund_id)}` : ''} · {r.matches} transaction
                    {r.matches === 1 ? '' : 's'}
                    {r.starts_on ? ` · from ${dayLabel(r.starts_on)}` : ''}
                  </span>
                </div>
                <span className="muted" aria-hidden="true">
                  ›
                </span>
              </button>
            </li>
          ))}
        </ul>
        {rules.data?.length === 0 && <p className="muted small">No rules yet.</p>}
      </Section>

      {editing && categories && (
        <RuleSheet
          rule={editing}
          categories={categories}
          funds={funds.data}
          onClose={() => setEditing(null)}
          onSave={async (body) => {
            const res = await api(editing.id ? `/rules/${editing.id}` : '/rules', {
              method: editing.id ? 'PUT' : 'POST',
              body,
            });
            await after(res, editing.id ? 'saved' : 'added');
          }}
          onDelete={
            editing.id
              ? async () => {
                  const res = await api(`/rules/${editing.id}`, { method: 'DELETE' });
                  await after(res, 'removed');
                }
              : null
          }
        />
      )}
    </>
  );
}

// "$50–$200", "over $100", "under $20" or nothing.
function amountRange(min: number | null, max: number | null) {
  if (min != null && max != null) return `${fmt(min)}–${fmt(max)}`;
  if (min != null) return `${fmt(min)} or more`;
  if (max != null) return `${fmt(max)} or less`;
  return '';
}

// What a rule is saved with.
interface RuleBody {
  pattern: string;
  category_id: number | null;
  min_amount: number | string;
  max_amount: number | string;
  fund_id: number | null;
  apply_past: boolean;
  include_by_hand: boolean;
}

function RuleSheet({
  rule,
  categories,
  funds,
  onClose,
  onSave,
  onDelete,
}: {
  rule: Partial<Rule>;
  categories: Category[];
  funds: FundPlan | null;
  onClose: () => void;
  onSave: (body: RuleBody) => Promise<void>;
  onDelete: (() => Promise<void>) | null;
}) {
  const [pattern, setPattern] = useState(rule.pattern || '');
  // '' (or null): leave the category alone, for a rule that only picks a fund.
  const [categoryId, setCategoryId] = useState<number | string | null | undefined>(
    rule.id ? rule.category_id : categories.find((c) => c.kind === 'expense')?.id,
  );
  // Only a new rule, or one that is already fund-only, may leave the category alone: turning a
  // category rule into one would hand its past transactions back to the bank's category, even
  // with re-sorting off.
  const canLeaveCategory = rule.id ? rule.category_id == null : (funds?.funds.length ?? 0) > 0;
  const [minAmount, setMinAmount] = useState(rule.min_amount ?? '');
  const [maxAmount, setMaxAmount] = useState(rule.max_amount ?? '');
  const [applyPast, setApplyPast] = useState(!rule.starts_on);
  const [fundId, setFundId] = useState(rule.fund_id ? String(rule.fund_id) : '');
  const [includeByHand, setIncludeByHand] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<{
    matches: number;
    by_hand: number;
    past: number;
    examples: string[];
  } | null>(null);
  const [error, setError] = useError();

  // Show what the rule would catch as you type.
  useEffect(() => {
    const text = pattern.trim();
    if (!text) {
      setPreview(null);
      return undefined;
    }
    const t = setTimeout(() => {
      const q = new URLSearchParams({ pattern: text, apply_past: String(applyPast) });
      if (minAmount !== '') q.set('min_amount', String(minAmount));
      if (maxAmount !== '') q.set('max_amount', String(maxAmount));
      api(`/rules/preview?${q}`)
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 250);
    return () => clearTimeout(t);
  }, [pattern, minAmount, maxAmount, applyPast]);

  const guard =
    <A extends unknown[]>(fn: (...args: A) => Promise<void>) =>
    async (...args: A) => {
      setError(null);
      try {
        await fn(...args);
      } catch (err) {
        setError(err);
      }
    };
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

  return (
    <Sheet title={rule.id ? 'Edit rule' : 'New rule'} onClose={onClose}>
      <form
        className="form"
        onSubmit={guard(async (e) => {
          e.preventDefault();
          setSaving(true);
          try {
            await onSave({
              pattern,
              category_id: categoryId ? Number(categoryId) : null,
              min_amount: minAmount,
              max_amount: maxAmount,
              fund_id: fundId ? Number(fundId) : null,
              apply_past: applyPast,
              include_by_hand: applyPast && Boolean(categoryId) && includeByHand,
            });
          } finally {
            setSaving(false);
          }
        })}
      >
        <label htmlFor="rule-pattern">If the merchant or description mentions</label>
        <input
          id="rule-pattern"
          value={pattern}
          onChange={(e) => setPattern(e.target.value)}
          placeholder="e.g. Kroger"
          required
        />
        <label htmlFor="rule-min">And the amount is (optional)</label>
        <div className="amount-range">
          <input
            id="rule-min"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            placeholder="From $0"
            value={minAmount}
            onChange={(e) => setMinAmount(e.target.value)}
            aria-label="Smallest amount"
          />
          <span className="muted" aria-hidden="true">
            to
          </span>
          <input
            id="rule-max"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            placeholder="Any"
            value={maxAmount}
            onChange={(e) => setMaxAmount(e.target.value)}
            aria-label="Largest amount"
          />
        </div>
        <label htmlFor="rule-cat">Put it in</label>
        <select id="rule-cat" value={categoryId ?? ''} onChange={(e) => setCategoryId(e.target.value)}>
          {canLeaveCategory && <option value="">Leave the category as it is</option>}
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {(funds?.funds.length ?? 0) > 0 && (
          <>
            <label htmlFor="rule-fund">And pay it from</label>
            <FundSelect id="rule-fund" plan={funds} value={fundId} onChange={setFundId} noneLabel="No sinking fund" />
          </>
        )}
        <label className="check">
          <input type="checkbox" checked={applyPast} onChange={(e) => setApplyPast(e.target.checked)} />
          Re-sort past transactions too
        </label>
        {/* A fund-only rule leaves categories alone, so it has no hand-picked ones to change. */}
        {applyPast && categoryId && preview && preview.by_hand > 0 && (
          <label className="check">
            <input type="checkbox" checked={includeByHand} onChange={(e) => setIncludeByHand(e.target.checked)} />
            Also change the {plural(preview.by_hand, 'one')} I set by hand
          </label>
        )}
        {preview && (
          <p className="muted small">
            {applyPast
              ? `Matches ${plural(preview.matches, 'transaction')}${preview.examples.length ? `, like ${preview.examples.join(', ')}` : ''}.`
              : `Past transactions stay where they are (${preview.past} match). New ones from ${rule.starts_on ? dayLabel(rule.starts_on) : 'today'} on get sorted.`}
            {applyPast && preview.by_hand > 0 && (!includeByHand || !categoryId)
              ? ` ${plural(preview.by_hand, 'one')} you set by hand will stay put.`
              : ''}
          </p>
        )}
        <ErrorNote error={error} />
        <button className="primary" disabled={saving}>
          Save
        </button>
        {onDelete && (
          <button type="button" className="secondary danger" onClick={guard(onDelete)}>
            Delete rule
          </button>
        )}
      </form>
    </Sheet>
  );
}
