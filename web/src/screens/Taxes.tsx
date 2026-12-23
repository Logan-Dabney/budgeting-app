import { useState } from 'react';
import type { ReactNode } from 'react';
import { api } from '../api/client.ts';
import { fetchFile } from '../api/files.ts';
import { AccountSettingsLink } from '../components/AccountSettingsLink.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { Bar } from '../components/Bar.tsx';
import { TAX_TAG_OPTIONS } from '../constants.ts';
import { fmt, fmt0, plural } from '../utils/format.ts';
import { shortDate } from '../utils/dates.ts';
import { shareOrSaveFile } from '../utils/files.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';

// The tax helper: what in your accounts may matter at tax time, added up per
// year. It's a tracker, not tax advice, and the screen says so.

// A transaction (or part of a split one) counted toward a tax total.
interface TaxItem {
  transaction_id: string;
  split_id?: number | null;
  split_of?: number;
  split_note?: string | null;
  name: string;
  date: string;
  account_name: string;
  amount: number;
  source: string;
}

// One kind of deduction or payment, with what's in it.
interface TaxBucket {
  emoji: string;
  label: string;
  count: number;
  total: number;
  items: TaxItem[];
}

// A dividend, interest payment, fund payout or sale.
interface IncomeItem {
  id?: number;
  transaction_id?: string;
  date: string;
  account_name: string;
  name: string;
  ticker: string | null;
  amount?: number;
  qualified?: boolean | null;
  term?: string;
  quantity?: number;
  gain?: number | null;
  proceeds?: number;
}

// GET /api/taxes?year=: one tax year.
interface TaxYear {
  year: number;
  is_current_year: boolean;
  filing_status: string;
  comparison: {
    itemized: number;
    standard: number;
    standard_year: number;
    likely: string;
    difference: number;
    salt_cap: number;
    salt_capped: boolean;
    salt_paid: number;
    charity_without_itemizing: number | null;
  };
  deductions: {
    mortgage_interest: {
      total: number | null;
      entered: number | null;
      mortgages: {
        account_id: string;
        name: string;
        source: string;
        amount: number | null;
        needs_rate: boolean;
        payments: number;
      }[];
    };
    property_tax: { total: number; entered: number | null; escrow_paid: number | null; items: TaxItem[] };
    state_local_tax: TaxBucket;
    charity: TaxBucket;
    medical: TaxBucket;
    hsa: TaxBucket;
  };
  income: {
    dividends: { items: IncomeItem[]; total: number; qualified: number };
    interest: { items: IncomeItem[]; total: number };
    bank_interest: { items: IncomeItem[]; total: number };
    gain_distributions: { items: IncomeItem[]; total: number };
    sales: {
      items: IncomeItem[];
      proceeds: number;
      gain: number;
      long_term: number;
      short_term: number;
      unknown_count: number;
    };
    tax_advantaged_accounts: string[];
  };
  paid: { federal_tax: TaxBucket };
}

const STATUS_LABEL: Record<string, string> = {
  single: 'Single',
  married_joint: 'Married, filing jointly',
  married_separate: 'Married, filing separately',
  head: 'Head of household',
};

export default function Taxes() {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const { data, error, reload } = useApi<TaxYear>(() => api(`/taxes?year=${year}`), [year]);
  const [open, setOpen] = useState<string | null>(null);

  return (
    <>
      <div className="row-head tax-years">
        <div className="segmented" role="group" aria-label="Tax year">
          {[thisYear - 1, thisYear].map((y) => (
            <button key={y} className={year === y ? 'on' : ''} aria-pressed={year === y} onClick={() => setYear(y)}>
              {y}
            </button>
          ))}
        </div>
        {data && <ExportButton year={year} />}
      </div>
      <ErrorNote error={error} onRetry={reload} />
      {!data && !error && <LoadingRows label="Loading taxes" rows={5} />}
      {data && (
        <>
          <TaxHero data={data} />
          <CompareCard data={data} onSaved={reload} />
          <DeductionsCard data={data} onOpen={setOpen} />
          <IncomeCard data={data} onOpen={setOpen} />
          <PaidCard data={data} onOpen={setOpen} />
          <p className="muted small center">
            A tracker to get you ready, not tax advice. Your 1098, 1099s and W-2 have the real numbers, and a tax pro
            can say what you can deduct.
          </p>
          {open && <DetailSheet which={open} data={data} onClose={() => setOpen(null)} onChanged={reload} />}
        </>
      )}
    </>
  );
}

function TaxHero({ data }: { data: TaxYear }) {
  const c = data.comparison;
  return (
    <section className="hero tax-hero">
      <span className="label">
        Deductions found {data.is_current_year ? 'so far ' : ''}in {data.year}
      </span>
      <strong>{fmt0(c.itemized)}</strong>
      <div className="hero-pills">
        <span className="hero-pill">
          Standard<b>{fmt0(c.standard)}</b>
        </span>
        <span className="hero-pill">{c.likely === 'itemize' ? 'Itemizing looks bigger' : 'Standard looks bigger'}</span>
      </div>
    </section>
  );
}

function CompareCard({ data, onSaved }: { data: TaxYear; onSaved: () => void }) {
  const c = data.comparison;
  const max = Math.max(c.itemized, c.standard);
  const [error, setError] = useError();
  const setStatus = async (filing_status: string) => {
    try {
      await api(`/taxes/${data.year}`, { method: 'PUT', body: { filing_status } });
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <section className="card">
      <div className="row-head">
        <h2>Standard or itemize?</h2>
      </div>
      <select
        className="tax-status"
        value={data.filing_status}
        onChange={(e) => setStatus(e.target.value)}
        aria-label="Filing status"
      >
        {Object.entries(STATUS_LABEL).map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
      <ErrorNote error={error} />
      <div className="compare">
        <div className="compare-row">
          <span>Adding it up</span>
          <strong>{fmt0(c.itemized)}</strong>
        </div>
        <Bar value={c.itemized} max={max} />
        <div className="compare-row">
          <span>Standard deduction</span>
          <strong>{fmt0(c.standard)}</strong>
        </div>
        <div className="bar" aria-hidden="true">
          <div className="bar-fill std" style={{ width: `${max ? (c.standard / max) * 100 : 0}%` }} />
        </div>
      </div>
      <p className="lead small-lead">
        {c.likely === 'itemize'
          ? `Itemizing is ${fmt0(c.difference)} more than the standard deduction so far.`
          : `The standard deduction is ${fmt0(c.difference)} more than what you've tracked so far.`}
      </p>
      <p className="muted small">
        Adding it up = mortgage interest + state and local taxes (up to {fmt0(c.salt_cap)}) + donations.
        {c.salt_capped && ` You paid ${fmt0(c.salt_paid)} in state and local taxes, over the cap.`} Medical costs only
        count past 7.5% of your income, so they're left out here.
        {c.charity_without_itemizing &&
          ` With the standard deduction, up to ${fmt0(c.charity_without_itemizing)} of cash donations can still count starting in 2026.`}
        {c.standard_year !== data.year &&
          ` Standard deduction shown is ${c.standard_year}'s; ${data.year}'s isn't known yet.`}
      </p>
    </section>
  );
}

function Row({
  emoji,
  label,
  sub,
  amount,
  onClick,
  muted,
}: {
  emoji: string;
  label: string;
  sub: string;
  amount: string;
  onClick: () => void;
  muted?: boolean;
}) {
  return (
    <li>
      <button className="txn as-button" onClick={onClick}>
        <span className="cat-icon sm" aria-hidden="true">
          {emoji}
        </span>
        <div className="txn-main">
          <span className="txn-name">{label}</span>
          {sub && <span className="txn-meta muted">{sub}</span>}
        </div>
        <span className={muted ? 'amount muted' : 'amount'}>{amount}</span>
      </button>
    </li>
  );
}

// The deductions kept as a plain list of tagged transactions, and the investment income sheets.
const BUCKETS = ['state_local_tax', 'charity', 'medical', 'hsa'] as const;
const isBucket = (id: string): id is (typeof BUCKETS)[number] => BUCKETS.some((b) => b === id);
const INCOME_SHEETS = ['dividends', 'interest', 'distributions', 'sales'] as const;
type IncomeSheetId = (typeof INCOME_SHEETS)[number];
const isIncomeSheet = (id: string): id is IncomeSheetId => INCOME_SHEETS.some((s) => s === id);

function DeductionsCard({ data, onOpen }: { data: TaxYear; onOpen: (which: string) => void }) {
  const d = data.deductions;
  const mi = d.mortgage_interest;
  const miSub =
    mi.entered != null
      ? 'From your 1098'
      : mi.mortgages.length === 0
        ? 'No mortgage added'
        : mi.mortgages.some((m) => m.needs_rate)
          ? 'Add your rate to estimate'
          : mi.mortgages.every((m) => m.source === 'lender')
            ? 'From your lender'
            : 'Estimated from your payments';
  const pt = d.property_tax;
  const ptSub =
    pt.entered != null
      ? 'Entered by you'
      : pt.items.length
        ? plural(pt.items.length, 'payment')
        : pt.escrow_paid != null
          ? `Paid through escrow · tap to add`
          : 'Tap to add';
  return (
    <section className="card">
      <h2>Possible deductions</h2>
      <ul className="list tight">
        <Row
          emoji="🏠"
          label="Mortgage interest"
          sub={miSub}
          amount={mi.total == null ? '—' : fmt(mi.total)}
          onClick={() => onOpen('mortgage_interest')}
        />
        <Row
          emoji="🏡"
          label="Property tax"
          sub={ptSub}
          amount={fmt(pt.total)}
          muted={!pt.total}
          onClick={() => onOpen('property_tax')}
        />
        {BUCKETS.map((id) => {
          const t = d[id];
          return (
            <Row
              key={id}
              emoji={t.emoji}
              label={t.label}
              sub={t.count ? plural(t.count, 'item') : 'None found yet'}
              amount={fmt(t.total)}
              muted={!t.total}
              onClick={() => onOpen(id)}
            />
          );
        })}
      </ul>
      <p className="muted small">
        Tap one to see what's in it. To add something the app missed, open it in Activity and give it a tax tag.
      </p>
    </section>
  );
}

function IncomeCard({ data, onOpen }: { data: TaxYear; onOpen: (which: string) => void }) {
  const inc = data.income;
  const interest = inc.interest.total + inc.bank_interest.total;
  const s = inc.sales;
  const any =
    inc.dividends.items.length ||
    inc.interest.items.length ||
    inc.bank_interest.items.length ||
    s.items.length ||
    inc.gain_distributions.items.length;
  return (
    <section className="card">
      <h2>Investment income</h2>
      <p className="muted small">What your 1099s will likely cover, from taxable accounts.</p>
      {any ? (
        <ul className="list tight">
          <Row
            emoji="🌱"
            label="Dividends"
            sub={
              inc.dividends.qualified
                ? `${fmt0(inc.dividends.qualified)} marked qualified`
                : plural(inc.dividends.items.length, 'payment')
            }
            amount={fmt(inc.dividends.total)}
            muted={!inc.dividends.total}
            onClick={() => onOpen('dividends')}
          />
          <Row
            emoji="🏦"
            label="Interest"
            sub="Bank and brokerage"
            amount={fmt(interest)}
            muted={!interest}
            onClick={() => onOpen('interest')}
          />
          {inc.gain_distributions.items.length > 0 && (
            <Row
              emoji="📦"
              label="Fund gain payouts"
              sub={plural(inc.gain_distributions.items.length, 'payout')}
              amount={fmt(inc.gain_distributions.total)}
              onClick={() => onOpen('distributions')}
            />
          )}
          <Row
            emoji="📈"
            label="Investments sold"
            sub={s.items.length ? `${plural(s.items.length, 'sale')} · gain estimated` : 'Nothing sold'}
            amount={s.items.length ? `${s.gain >= 0 ? '+' : '−'}${fmt(Math.abs(s.gain))}` : fmt(0)}
            muted={!s.items.length}
            onClick={() => onOpen('sales')}
          />
        </ul>
      ) : (
        <p className="muted">No dividends, interest or sales in {data.year} yet.</p>
      )}
      {inc.tax_advantaged_accounts.length > 0 && (
        <p className="muted small">Left out (taxed differently): {inc.tax_advantaged_accounts.join(', ')}.</p>
      )}
    </section>
  );
}

function PaidCard({ data, onOpen }: { data: TaxYear; onOpen: (which: string) => void }) {
  const t = data.paid.federal_tax;
  if (!t.count) return null;
  return (
    <section className="card">
      <h2>Taxes you've paid</h2>
      <ul className="list tight">
        <Row
          emoji={t.emoji}
          label="Federal tax payments"
          sub={`${plural(t.count, 'payment')} · not a deduction`}
          amount={fmt(t.total)}
          onClick={() => onOpen('federal_tax')}
        />
      </ul>
      <p className="muted small">
        Estimated payments count toward what you owe. Withholding from your paycheck is on your W-2.
      </p>
    </section>
  );
}

// ---- Detail sheets -----------------------------------------------------------

function DetailSheet({
  which,
  data,
  onClose,
  onChanged,
}: {
  which: string;
  data: TaxYear;
  onClose: () => void;
  onChanged: () => void;
}) {
  const d = data.deductions;
  if (which === 'mortgage_interest') return <MortgageSheet data={data} onClose={onClose} onChanged={onChanged} />;
  if (which === 'property_tax') return <PropertyTaxSheet data={data} onClose={onClose} onChanged={onChanged} />;
  if (isIncomeSheet(which)) return <IncomeSheet which={which} data={data} onClose={onClose} />;
  const bucket = which === 'federal_tax' ? data.paid.federal_tax : isBucket(which) ? d[which] : undefined;
  if (!bucket) return null;
  const notes: Record<string, string> = {
    medical:
      "Only the part over 7.5% of your income can be deducted, and only if you itemize. Pharmacy runs aren't added on their own, since most aren't medical.",
    hsa: "Money your employer takes from your paycheck for an HSA is already on your W-2, so it won't show here.",
    charity: 'Keep the receipt for any single gift of $250 or more.',
    state_local_tax: 'State income tax from your paycheck is on your W-2.',
  };
  return (
    <Sheet title={bucket.label} onClose={onClose}>
      <dl className="facts">
        <div>
          <dt>{data.year} total</dt>
          <dd>{fmt(bucket.total)}</dd>
        </div>
      </dl>
      {notes[which] && <p className="muted small">{notes[which]}</p>}
      <TaggedList items={bucket.items} tag={which} onChanged={onChanged} />
    </Sheet>
  );
}

const itemKey = (t: TaxItem) => `${t.transaction_id}:${t.split_id ?? ''}`;
const tagLabel = (id: string) =>
  TAX_TAG_OPTIONS.find((o) => o.id === id)?.label ??
  (id === 'none' ? 'Not tax-related' : id === 'auto' ? 'the app' : id);

function TaggedList({ items, tag, onChanged }: { items: TaxItem[]; tag: string; onChanged: () => void }) {
  const [error, setError] = useError();
  // The rows as the sheet opened, so a retagged row stays put (with Undo) while the totals reload.
  const [rows] = useState(items);
  const [moved, setMoved] = useState<Record<string, string>>({});
  if (!rows.length) return <p className="muted">Nothing here yet. Open a transaction in Activity to tag it.</p>;
  const retag = async (t: TaxItem, value: string) => {
    setError(null);
    try {
      // A part of a split transaction has its own tag.
      const path =
        t.split_id != null
          ? `/transactions/${encodeURIComponent(t.transaction_id)}/splits/${t.split_id}/tax`
          : `/transactions/${encodeURIComponent(t.transaction_id)}/tax`;
      await api(path, { method: 'PUT', body: { tag: value === 'auto' ? null : value } });
      setMoved((m) => {
        const next = { ...m };
        if (value === tag || (value === 'auto' && t.source !== 'you')) delete next[itemKey(t)];
        else next[itemKey(t)] = value;
        return next;
      });
      onChanged();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <>
      <ErrorNote error={error} />
      <ul className="list tight">
        {rows.map((t) => (
          <li key={itemKey(t)} className="acct tax-item">
            <div>
              <span>{t.name}</span>
              <span className="muted small">
                {shortDate(t.date)} · {t.account_name}
                {t.source === 'you' ? ' · tagged by you' : ''}
                {t.split_id != null && ` · part of ${fmt(t.split_of)}${t.split_note ? ` (${t.split_note})` : ''}`}
              </span>
              {moved[itemKey(t)] && (
                <span className="small" role="status">
                  {moved[itemKey(t)] === 'auto'
                    ? 'Left to the app to decide.'
                    : `Moved to ${tagLabel(moved[itemKey(t)])}.`}{' '}
                  <button className="link" onClick={() => retag(t, t.source === 'you' ? tag : 'auto')}>
                    Undo
                  </button>
                </span>
              )}
            </div>
            <div className="tax-item-end">
              <strong>{fmt(t.amount)}</strong>
              <select
                className="tag-select"
                value={moved[itemKey(t)] ?? tag}
                onChange={(e) => retag(t, e.target.value)}
                aria-label={`Tax tag for ${t.name}`}
              >
                {TAX_TAG_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
                <option value="none">Not tax-related</option>
                {t.source === 'you' && (
                  <option value="auto">{t.split_id != null ? 'Same as the charge' : 'Let the app decide'}</option>
                )}
              </select>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function EnteredAmount({
  year,
  field,
  value,
  label,
  hint,
  onChanged,
}: {
  year: number;
  field: string;
  value: number | null;
  label: string;
  hint?: ReactNode;
  onChanged: () => void;
}) {
  const [text, setText] = useState(value != null ? String(value) : '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();
  const save = async (v: number | null) => {
    setError(null);
    setSaving(true);
    try {
      await api(`/taxes/${year}`, { method: 'PUT', body: { [field]: v } });
      onChanged();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        save(text === '' ? null : Number(text));
      }}
    >
      <label htmlFor={`tax-${field}`}>{label}</label>
      <div className="money-input">
        <span aria-hidden="true">$</span>
        <input
          id={`tax-${field}`}
          inputMode="decimal"
          value={text}
          placeholder="0.00"
          onChange={(e) => setText(e.target.value.replace(/[^0-9.]/g, ''))}
        />
      </div>
      {hint && <p className="muted small">{hint}</p>}
      <ErrorNote error={error} />
      <button className="primary" disabled={saving}>
        Save
      </button>
      {value != null && (
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setText('');
            save(null);
          }}
        >
          Use the app's number
        </button>
      )}
    </form>
  );
}

function MortgageSheet({ data, onClose, onChanged }: { data: TaxYear; onClose: () => void; onChanged: () => void }) {
  const mi = data.deductions.mortgage_interest;
  return (
    <Sheet title="Mortgage interest" onClose={onClose}>
      <dl className="facts">
        {mi.mortgages.map((m) => (
          <div key={m.account_id}>
            <dt>
              {m.name}{' '}
              <span className="muted small">
                ({m.source === 'lender' ? 'from lender' : `estimate, ${plural(m.payments, 'payment')}`})
              </span>
            </dt>
            <dd>{m.amount == null ? (m.needs_rate ? 'Needs rate' : '—') : fmt(m.amount)}</dd>
          </div>
        ))}
        {mi.entered != null && (
          <div>
            <dt>From your 1098</dt>
            <dd>{fmt(mi.entered)}</dd>
          </div>
        )}
      </dl>
      {mi.mortgages.length === 0 && (
        <p className="muted">
          Add your mortgage in <AccountSettingsLink back="taxes" /> to estimate this.
        </p>
      )}
      {mi.mortgages.some((m) => m.source === 'estimate') && (
        <p className="muted small">
          Worked out from each mortgage payment and your rate. Your lender's 1098 (box 1) is the real number; enter it
          here when it arrives in January.
        </p>
      )}
      <EnteredAmount
        year={data.year}
        field="mortgage_interest"
        value={mi.entered}
        label="Interest from your 1098"
        onChanged={onChanged}
      />
    </Sheet>
  );
}

function PropertyTaxSheet({ data, onClose, onChanged }: { data: TaxYear; onClose: () => void; onChanged: () => void }) {
  const pt = data.deductions.property_tax;
  return (
    <Sheet title="Property tax" onClose={onClose}>
      <dl className="facts">
        <div>
          <dt>Counted for {data.year}</dt>
          <dd>{fmt(pt.total)}</dd>
        </div>
        {pt.escrow_paid != null && (
          <div>
            <dt>Paid into escrow</dt>
            <dd>{fmt(pt.escrow_paid)}</dd>
          </div>
        )}
      </dl>
      {pt.escrow_paid != null && (
        <p className="muted small">
          Escrow covers property tax and homeowners insurance together, so the app can't split it. Your 1098 (box 10) or
          the county's tax bill shows the property tax part.
        </p>
      )}
      <EnteredAmount
        year={data.year}
        field="property_tax"
        value={pt.entered}
        label={`Property tax for ${data.year}`}
        hint={pt.items.length ? 'Entering a number replaces the payments below.' : null}
        onChanged={onChanged}
      />
      {pt.items.length > 0 && (
        <>
          <h3 className="sub">Payments found</h3>
          <TaggedList items={pt.items} tag="property_tax" onChanged={onChanged} />
        </>
      )}
    </Sheet>
  );
}

const TERM: Record<string, string> = {
  long: 'long term',
  short: 'short term',
  mixed: 'long + short term',
  unknown: 'cost unknown',
  unknown_term: 'some at average cost',
};

function IncomeSheet({ which, data, onClose }: { which: IncomeSheetId; data: TaxYear; onClose: () => void }) {
  const inc = data.income;
  const config = {
    dividends: { title: 'Dividends', items: inc.dividends.items, total: inc.dividends.total },
    interest: {
      title: 'Interest',
      items: [...inc.bank_interest.items, ...inc.interest.items].sort((a, b) => b.date.localeCompare(a.date)),
      total: inc.interest.total + inc.bank_interest.total,
    },
    distributions: {
      title: 'Fund gain payouts',
      items: inc.gain_distributions.items,
      total: inc.gain_distributions.total,
    },
    sales: { title: 'Investments sold', items: inc.sales.items, total: inc.sales.gain },
  }[which];
  const s = inc.sales;
  return (
    <Sheet title={config.title} onClose={onClose}>
      {which === 'sales' ? (
        <>
          <dl className="facts">
            <div>
              <dt>Sold for</dt>
              <dd>{fmt(s.proceeds)}</dd>
            </div>
            <div>
              <dt>Long-term gain</dt>
              <dd>{fmt(s.long_term)}</dd>
            </div>
            <div>
              <dt>Short-term gain</dt>
              <dd>{fmt(s.short_term)}</dd>
            </div>
            {Math.abs(s.gain - s.long_term - s.short_term) >= 0.01 && (
              <div>
                <dt>Holding time unknown</dt>
                <dd>{fmt(s.gain - s.long_term - s.short_term)}</dd>
              </div>
            )}
            <div>
              <dt>Total gain</dt>
              <dd className={s.gain >= 0 ? 'pos' : 'neg'}>{fmt(s.gain)}</dd>
            </div>
          </dl>
          <p className="muted small">
            Estimated by matching each sale to the oldest shares first. Held over a year = long term (usually taxed
            lower). Your brokerage's 1099-B is the real number.
            {s.unknown_count > 0 &&
              ` ${plural(s.unknown_count, 'sale')} had no cost history, so ${s.unknown_count === 1 ? "it's" : "they're"} left out of the gain.`}
          </p>
        </>
      ) : (
        <dl className="facts">
          <div>
            <dt>{data.year} total</dt>
            <dd>{fmt(config.total)}</dd>
          </div>
        </dl>
      )}
      {config.items.length === 0 ? (
        <p className="muted">None in {data.year}.</p>
      ) : (
        <ul className="list tight">
          {config.items.map((t) => (
            <li key={t.id ?? t.transaction_id} className="acct">
              <div>
                <span>
                  {which === 'sales'
                    ? `Sold ${Number((t.quantity ?? 0).toFixed(4))} ${t.ticker ?? t.name}`
                    : t.ticker
                      ? `${t.ticker}`
                      : t.name}
                </span>
                <span className="muted small">
                  {shortDate(t.date)} · {t.account_name}
                  {which === 'sales' && ` · ${TERM[t.term ?? '']}`}
                  {which === 'dividends' && t.qualified === true && ' · qualified'}
                  {which === 'distributions' && ` · ${t.term} term`}
                </span>
              </div>
              {which === 'sales' ? (
                <strong className={t.gain == null ? 'muted' : t.gain >= 0 ? 'pos' : 'neg'}>
                  {t.gain == null ? fmt(t.proceeds) : `${t.gain >= 0 ? '+' : '−'}${fmt(Math.abs(t.gain))}`}
                </strong>
              ) : (
                <strong className="pos">{fmt(t.amount)}</strong>
              )}
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

// ---- CSV export --------------------------------------------------------------

function ExportButton({ year }: { year: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useError();
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const file = await fetchFile(`/taxes/${year}/export.csv`, `taxes-${year}.csv`, 'text/csv');
      await shareOrSaveFile(file, `Taxes ${year}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button className="chip" onClick={download} disabled={busy}>
        {busy ? 'Making file…' : '⬇︎ Export CSV'}
      </button>
      {error && <span className="field-error">{error.message}</span>}
    </>
  );
}
