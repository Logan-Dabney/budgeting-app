import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { Category, CategoryKind } from '../../../shared/types/categories.ts';
import type { FundPlan } from '../../../shared/types/funds.ts';
import type { RecentProblem, RecentProblems } from '../../../shared/types/problems.ts';
import type { Health, ServerInfo } from '../../../shared/types/server.ts';
import { pushSupport, isPushOn, enablePush, disablePush } from '../api/push.ts';
import { api, ApiError, faceIdOnThisDevice, setFaceIdOnThisDevice } from '../api/client.ts';
import { Header } from '../components/Header.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { SaveButton } from '../components/SaveButton.tsx';
import { Section } from '../components/Section.tsx';
import { ThemePicker } from '../components/ThemePicker.tsx';
import {
  faceIdCancelled,
  faceIdKeyOnThisDevice,
  faceIdSupported,
  forgetFaceIdKey,
  setUpFaceId,
  turnOffFaceId,
} from '../api/faceid.ts';
import { FaceIdGlyph } from '../components/FaceIdGlyph.tsx';
import { OtherPhones } from '../components/OtherPhones.tsx';
import type { PasskeyRow } from '../types/passkeys.ts';
import { FundSelect, fundEmoji } from '../components/FundSelect.tsx';
import {
  dayAndTime,
  dayLabel,
  hourText,
  localToday,
  relativeDay,
  shiftDay,
  shortDateFromTimestamp,
} from '../utils/dates.ts';
import { shareOrSaveFile } from '../utils/files.ts';
import { fetchFile } from '../api/files.ts';
import { fmt, fmt0, isAmountText, keepAmountChars, plural } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';
import { useOtherPhones } from '../hooks/useOtherPhones.ts';
import { useSave } from '../hooks/useSave.ts';
import { MIN_PASSCODE_LENGTH, REPO_URL } from '../constants.ts';

const KINDS: Record<CategoryKind, string> = { expense: 'Spending', income: 'Income', transfer: 'Ignored (transfers)' };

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
  paycheckAlertsEnabled: boolean;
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
  | 'refundAlertsEnabled'
  | 'paycheckAlertsEnabled';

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
  params = new URLSearchParams(),
}: {
  onSignOut: () => void;
  // view=alerts opens the Alerts card (the bell's "Alert settings"), view=faceid the Face ID one.
  params?: URLSearchParams;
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

  const person = info?.person;
  const isOwner = person?.role === 'owner';

  return (
    <>
      <Header title="Settings" settings />
      <ErrorNote error={editCat ? null : error} />
      <ErrorNote
        error={cats.error || settings.error || rules.error}
        onRetry={() => Promise.all([cats.reload(), settings.reload(), rules.reload()])}
      />

      <h2 className="group-h">Accounts</h2>
      <a className="card settings-row" href="#/settings/accounts">
        <span>
          <strong>Accounts</strong>
          <span className="muted small">
            {person?.role === 'member' ? 'Link a bank' : 'Link or unlink a bank'}, add an account yourself, edit
            details, import a file
          </span>
        </span>
        <svg className="row-chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9 6l6 6-6 6" />
        </svg>
      </a>

      {isOwner && !info?.demo && (
        <a className="card settings-row" href="#/budget?setup=1">
          <span>
            <strong>Setup steps</strong>
            <span className="muted small">Plaid keys, accounts and a first budget, in order</span>
          </span>
          <svg className="row-chevron" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 6l6 6-6 6" />
          </svg>
        </a>
      )}

      <h2 className="group-h">Appearance</h2>
      <ThemePicker />

      <h2 className="group-h">Security</h2>
      <FaceIdCard show={params.get('view') === 'faceid'} />
      {person?.role === 'member' && <PasscodeCard />}
      {isOwner && !info?.demo && (
        <a className="card settings-row" href="#/settings/people">
          <span>
            <strong>People</strong>
            <span className="muted small">Give someone their own sign-in to the same budget</span>
          </span>
          <svg className="row-chevron" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 6l6 6-6 6" />
          </svg>
        </a>
      )}
      <section className="card lock-card">
        <button className="secondary" onClick={onSignOut}>
          Lock the app
        </button>
        <p className="muted small">
          {faceIdOnThisDevice() ? 'Unlock again with Face ID.' : "You'll need your passcode to get back in."}
        </p>
      </section>

      <h2 className="group-h">Alerts</h2>
      <Notifications
        settings={settings.data}
        loading={settings.loading}
        onSave={saveSettings}
        show={params.get('view') === 'alerts'}
      />

      <h2 className="group-h">Budgeting</h2>
      <Section
        id="settings.categories"
        title="Categories"
        defaultOpen={false}
        summary={cats.data ? String(cats.data.length) : null}
        action={
          <button className="link add-btn" onClick={() => setEditCat({ kind: 'expense', monthly_budget: 0 })}>
            Add
          </button>
        }
      >
        {cats.loading && !cats.data && <p className="muted small">Loading…</p>}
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

      {(settings.data || !settings.error) && (
        <Section id="settings.leftover" title="Leftover money" defaultOpen={false}>
          {settings.data ? (
            <Preferences value={settings.data} onSave={saveSettings} />
          ) : (
            <p className="muted small">Loading…</p>
          )}
        </Section>
      )}

      {isOwner && (
        <>
          <h2 className="group-h">Server</h2>
          <a className="card settings-row" href="#/settings/services">
            <span>
              <strong>Keys and services</strong>
              <span className="muted small">
                Plaid, Claude and home value keys, spending limits, backup passphrase, time zone
              </span>
            </span>
            <svg className="row-chevron" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </a>

          {!info?.demo && <RecentProblemsCard version={info?.version} />}
        </>
      )}

      <h2 className="group-h">Your data</h2>
      {isOwner && <BackupsCard />}

      <ExportCard />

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
    <form
      className="form"
      onChange={(e) => {
        (e.target as HTMLElement).removeAttribute('aria-invalid');
        result.reset();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        result.save(async () => {
          checkNumbers([
            [true, 'pref-months', 'Emergency fund size', months],
            [true, 'pref-debt-rate', 'The APR for paying extra on debt', debtRate],
            [true, 'pref-debt-share', 'The share toward that debt', debtShare],
            [true, 'pref-invest', 'The share to invest', invest],
          ]);
          await onSave({
            emergencyFundMonths: Number(months),
            investShare: Number(invest) / 100,
            debtMinRate: Number(debtRate),
            debtShare: Number(debtShare) / 100,
          });
        });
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
  );
}

// Throws when a shown number field is empty or not a number, so an empty box isn't saved as 0,
// and puts the cursor in that field. Each entry: whether the field is shown, its id, what it's
// called in the message, what's typed.
function checkNumbers(fields: [boolean, string, string, string][]) {
  const bad = fields.find(([shown, , , text]) => shown && !isAmountText(text));
  if (!bad) return;
  const input = document.getElementById(bad[1]);
  input?.setAttribute('aria-invalid', 'true');
  input?.focus();
  throw new Error(`${bad[2]} needs a number.`);
}

function Notifications({
  settings,
  loading,
  onSave,
  show,
}: {
  settings: AppSettings | null;
  loading: boolean;
  // Open the card and scroll to it.
  show: boolean;
  onSave: (body: Partial<AppSettings>) => Promise<void>;
}) {
  const result = useSave();
  const support = pushSupport();
  const others = useOtherPhones();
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
    paycheckAlertsEnabled: true,
  });
  const [hour, setHour] = useState('18');
  const [digest, setDigest] = useState(true);
  const [report, setReport] = useState(true);
  const [reportHour, setReportHour] = useState('9');

  useEffect(() => {
    if (support.supported)
      isPushOn()
        .then(setOn)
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
      paycheckAlertsEnabled: settings.paycheckAlertsEnabled,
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
      show={show}
      summary={support.supported ? (on ? 'Phone: On' : 'Phone: Off') : null}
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
      <OtherPhones {...others} />
      {message && (
        <p className="note" role="status">
          {message}
        </p>
      )}
      <ErrorNote error={error} />
      {!settings && loading && <p className="muted small">Loading…</p>}
      {settings && (
        <form
          className="form"
          onChange={(e) => {
            (e.target as HTMLElement).removeAttribute('aria-invalid');
            result.reset();
          }}
          onSubmit={(e) => {
            e.preventDefault();
            result.save(async () => {
              checkNumbers([
                [kinds.budgetAlertsEnabled, 'n-percent', 'Category near its budget: the percent', percent],
                [kinds.largeAlertsEnabled, 'n-large', 'Large charges: the amount', large],
                [kinds.lowBalanceAlertsEnabled, 'n-lowbal', 'Checking may run low: the amount', lowBal],
                [kinds.refundAlertsEnabled, 'n-refund', 'Refund posted: the smallest amount', refund],
              ]);
              await onSave({
                budgetAlertPercent: Number(percent),
                largeChargeAmount: Number(large),
                lowBalanceAmount: Number(lowBal),
                refundAlertAmount: Number(refund),
                ...kinds,
                digestHour: Number(hour),
                digestEnabled: digest,
                reportEnabled: report,
                reportHour: Number(reportHour),
              });
            });
          }}
        >
          <p className="muted small">These choices are for everyone who uses this app, not only this phone.</p>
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
            <input
              type="checkbox"
              checked={kinds.paycheckAlertsEnabled}
              onChange={switchKind('paycheckAlertsEnabled')}
            />
            Paycheck is in, with what’s left to use
          </label>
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
            Monthly report on the 1st, and your year in review in January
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

// Errors and warnings from the server's log, so they can be read without the server at hand.
const FIRST_PROBLEMS = 5;
const PROBLEM_LEVELS: Record<RecentProblem['level'], string> = { error: 'Error', warning: 'Warning' };
const problemTimes = (p: RecentProblem) =>
  p.count > 1 ? `${dayAndTime(p.lastAt)}, ${p.count} times since ${relativeDay(p.firstAt)}` : dayAndTime(p.lastAt);

function RecentProblemsCard({ version }: { version?: string }) {
  const recent = useApi<RecentProblems>(() => api('/problems'), []);
  const [showAll, setShowAll] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useError();
  const problems = recent.data?.problems;
  const shown = problems?.slice(0, showAll ? undefined : FIRST_PROBLEMS) ?? [];
  const copyResult = useRef<HTMLDivElement>(null);
  // The server's own words point here for details.
  const loadError =
    recent.error instanceof ApiError && recent.error.status >= 500
      ? new Error("Couldn't load recent problems.")
      : recent.error;

  useEffect(() => {
    if (copied || error) copyResult.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [copied, error]);

  const copy = async () => {
    setError(null);
    setCopied(false);
    try {
      const lines = shown.map(
        (p) =>
          `${p.lastAt} ${PROBLEM_LEVELS[p.level]}: ${p.message}${p.count > 1 ? ` (${p.count} times since ${p.firstAt})` : ''}`,
      );
      await navigator.clipboard.writeText([`Budget ${version ?? 'version unknown'}`, ...lines].join('\n'));
      setCopied(true);
    } catch {
      setError(new Error("Couldn't copy. Press and hold the text to copy it instead."));
    }
  };

  return (
    <Section
      id="settings.problems"
      title="Recent problems"
      defaultOpen={false}
      summary={!problems ? null : problems.length || 'None'}
    >
      <ErrorNote error={loadError} onRetry={recent.reload} />
      {!problems && recent.loading && <p className="muted small">Loading…</p>}
      {problems?.length === 0 && <p className="muted small">The server has logged no errors or warnings.</p>}
      {problems && problems.length > 0 && (
        <>
          <ul className="list problem-list">
            {shown.map((p) => (
              <li key={`${p.level} ${p.message}`}>
                <span>{p.message}</span>
                <span className="muted small">
                  <span className={p.level === 'error' ? 'neg' : undefined}>{PROBLEM_LEVELS[p.level]}</span> ·{' '}
                  {problemTimes(p)}
                </span>
              </li>
            ))}
          </ul>
          {problems.length > FIRST_PROBLEMS && (
            <button className="link" onClick={() => setShowAll(!showAll)}>
              {showAll ? 'Show less' : `Show ${problems.length - FIRST_PROBLEMS} more`}
            </button>
          )}
          <p className="muted small">
            These can name your banks, accounts and home. Take those out before you post a copy anywhere.
          </p>
          <button className="secondary" onClick={copy}>
            {problems.length === 1
              ? 'Copy it'
              : shown.length < problems.length
                ? `Copy these ${shown.length}`
                : `Copy all ${problems.length}`}
          </button>
          <div ref={copyResult} className="save-result">
            {copied && (
              <p className="note" role="status">
                Copied. Take out names before you post it.
              </p>
            )}
            <ErrorNote error={error} />
          </div>
        </>
      )}
    </Section>
  );
}

// Nightly encrypted backups to a folder off the server.
const sizeText = (b: number) =>
  b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;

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

  const summary = !s ? null : !s.enabled ? (
    'Off'
  ) : s.stale ? (
    <span className="neg">⚠ Stopped</span>
  ) : s.lastSuccess ? (
    'On'
  ) : (
    'Waiting'
  );
  return (
    <Section id="settings.backups" title="Backups" defaultOpen={false} summary={summary}>
      <ErrorNote error={status.error} />
      {s && !s.enabled && (
        <p className="note warn">
          Backups are off: {s.problem}.{' '}
          {/passphrase/.test(s.problem) && (
            <>
              Set it in <a href="#/settings/services">Keys and services</a>.{' '}
            </>
          )}
          The{' '}
          <a href={`${REPO_URL}/blob/main/docs/backups.md`} target="_blank" rel="noreferrer">
            backups guide
          </a>{' '}
          shows how to turn them on.
        </p>
      )}
      {s?.enabled && (
        <div className="form">
          {s.stale && (
            <p className="note warn">
              No backup since {s.lastSuccess ? dayAndTime(s.lastSuccess) : 'they were turned on'}.
              {s.lastError ? ` ${s.lastError}` : ''}
            </p>
          )}
          <p className="small">
            {s.lastSuccess ? (
              <>
                Last backup <strong>{dayAndTime(s.lastSuccess)}</strong>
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
            The passcode, the encryption key and the passphrase that opens it are not in there: keep all three in your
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
function FaceIdCard({ show }: { show: boolean }) {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [on, setOn] = useState(faceIdOnThisDevice);
  const keys = useApi<PasskeyRow[]>(() => api('/passkeys'), []);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useError();
  const [passcode, setPasscode] = useState('');
  const thisKey = faceIdKeyOnThisDevice();

  useEffect(() => {
    faceIdSupported().then(setSupported);
  }, []);

  const wrongPasscode = (err: unknown) => err instanceof ApiError && err.status === 401;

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
      if (wrongPasscode(err)) setError(new Error("That passcode didn't work."));
      else if (!faceIdCancelled(err)) setError(err);
    } finally {
      setBusy(false);
    }
  };
  // Removes this phone's key too, so Face ID can be turned on here again.
  const turnOff = async () => {
    setBusy(true);
    setError(null);
    setMessage('');
    try {
      const key = await turnOffFaceId(passcode);
      setPasscode('');
      setOn(false);
      setMessage(
        key === 'removed'
          ? 'Face ID is off on this phone, and its key is removed. The app stays signed in here.'
          : key === 'unknown'
            ? 'Face ID is off on this phone. To turn it on here again later, first remove this phone from the list below.'
            : 'Face ID is off on this phone. Its key isn’t on your list any more. If you can’t turn it on here again, the key is someone else’s, and they have to remove it in their own Settings.',
      );
      await keys.reload();
    } catch (err) {
      setOn(faceIdOnThisDevice());
      setError(wrongPasscode(err) ? new Error("That passcode didn't work.") : err);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (key: PasskeyRow) => {
    const mine = key.id === thisKey;
    if (
      !window.confirm(
        mine
          ? on
            ? "Remove the Face ID key for this phone? You'll unlock the app here with your passcode. If you opened it with Face ID, it locks now."
            : 'Remove the Face ID key for this phone?'
          : `Remove the Face ID key for ${key.name}? That device will need the passcode to unlock the app.`,
      )
    )
      return;
    setError(null);
    try {
      await api(`/passkeys/${encodeURIComponent(key.id)}`, { method: 'DELETE' });
      if (mine) {
        forgetFaceIdKey();
        setFaceIdOnThisDevice(false);
        setOn(false);
      }
      await keys.reload();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <Section id="settings.faceid" title="Face ID" defaultOpen={false} show={show} summary={on ? 'On' : 'Off'}>
      {supported === false && !on ? (
        <p className="muted small">
          This browser can't use Face ID. Open the app from your home screen on your iPhone to turn it on.
        </p>
      ) : (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            if (on) turnOff();
            else turnOn();
          }}
        >
          <p className="muted small">
            {on
              ? 'The app asks for Face ID when you open it and after a minute away. Your passcode still works if Face ID fails. Enter your passcode to turn it off.'
              : "Unlock the app with Face ID instead of staying signed in on this phone. It's asked for each time you open the app. Enter your passcode to turn it on."}
          </p>
          <label htmlFor="faceid-passcode">Passcode</label>
          <input
            id="faceid-passcode"
            type="password"
            autoComplete="current-password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
          />
          {on ? (
            <button className="secondary" disabled={busy || !passcode}>
              {busy ? 'One moment…' : 'Turn off on this phone'}
            </button>
          ) : (
            <button className="primary faceid-button" disabled={busy || supported === null || !passcode}>
              <FaceIdGlyph />
              {busy ? 'One moment…' : 'Turn on Face ID'}
            </button>
          )}
        </form>
      )}
      {message && (
        <p className="note" role="status">
          {message}
        </p>
      )}
      <ErrorNote error={error} />
      {(keys.data?.length ?? 0) > 0 && (
        <>
          <p className="muted small">Devices that can unlock the app</p>
          <ul className="list tight">
            {keys.data?.map((k) => (
              <li key={k.id}>
                <div className="acct">
                  <div>
                    <span>
                      {k.name}
                      {k.id === thisKey ? ' (this phone)' : ''}
                    </span>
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

// Settings > Your passcode, for a member. The owner's is APP_PASSCODE, on the server.
function PasscodeCard() {
  const result = useSave();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');

  const change = async () => {
    if (next.length < MIN_PASSCODE_LENGTH)
      throw new Error(`Your new passcode needs at least ${MIN_PASSCODE_LENGTH} characters.`);
    if (next !== again) throw new Error("The new passcodes aren't the same.");
    try {
      await api('/passcode', { method: 'PUT', body: { passcode: current, new_passcode: next } });
    } catch (err) {
      throw err instanceof ApiError && err.status === 401 ? new Error("Your current passcode didn't work.") : err;
    }
    setCurrent('');
    setNext('');
    setAgain('');
  };

  return (
    <Section id="settings.passcode" title="Your passcode" defaultOpen={false}>
      <form
        className="form"
        onChange={result.reset}
        onSubmit={(e) => {
          e.preventDefault();
          result.save(change);
        }}
      >
        <p className="muted small">
          Changing it signs you out on your other devices. If you think someone else got in, also look through the
          devices under Face ID, and turn off notifications on your other phones under Alerts.
        </p>
        <label htmlFor="passcode-current">Current passcode</label>
        <input
          id="passcode-current"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
        <label htmlFor="passcode-new">New passcode (at least {MIN_PASSCODE_LENGTH} characters)</label>
        <input
          id="passcode-new"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
        <label htmlFor="passcode-again">New passcode again</label>
        <input
          id="passcode-again"
          type="password"
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />
        <SaveButton
          {...result}
          disabled={!current || !next || !again}
          savedText="Your passcode is changed, and your other devices are signed out."
        />
      </form>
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
  // A newer rule for the same words, amount range and kind takes over from its start day, so the
  // older one sorts only what comes before: " · until" the day before the next one's start.
  const untilNote = (r: Rule): string => {
    const next = (rules.data ?? [])
      .filter(
        (n) =>
          n.id > r.id &&
          n.starts_on &&
          n.pattern.toLowerCase() === r.pattern.toLowerCase() &&
          n.min_amount === r.min_amount &&
          n.max_amount === r.max_amount &&
          (n.category_id == null) === (r.category_id == null),
      )
      .sort((a, b) => a.id - b.id)[0];
    return next?.starts_on ? ` · until ${dayLabel(shiftDay(next.starts_on, -1))}` : '';
  };
  const [editing, setEditing] = useState<Partial<Rule> | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useError();

  const after = async (res: { recategorized?: number } | undefined, verb: string) => {
    setEditing(null);
    setMessage(`Rule ${verb}.${res?.recategorized ? ` ${plural(res.recategorized, 'transaction')} re-sorted.` : ''}`);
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
          <button className="link add-btn" onClick={() => setEditing({})}>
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
                    {r.fund_id && fundName(r.fund_id)
                      ? ` · ${fundEmoji(funds.data, r.fund_id)} ${fundName(r.fund_id)}`
                      : ''}{' '}
                    · {plural(r.matches, 'transaction')}
                    {r.starts_on ? ` · from ${dayLabel(r.starts_on)}` : ''}
                    {untilNote(r)}
                  </span>
                </div>
                <span className="muted" aria-hidden="true">
                  ›
                </span>
              </button>
            </li>
          ))}
        </ul>
        {!rules.data && !rules.error && <p className="muted small">Loading…</p>}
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
                  const n = editing.matches ?? 0;
                  if (
                    !window.confirm(
                      `Delete the "${editing.pattern}" rule?${n ? ` Its ${plural(n, 'transaction')} will be sorted again.` : ''}`,
                    )
                  )
                    return;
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
              : `Past transactions stay where they are (${preview.past} match). New ones from today on get sorted.`}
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
