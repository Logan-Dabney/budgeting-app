import { useEffect, useState } from 'react';
import type { ComponentProps, FormEvent } from 'react';
import { usePlaidLink } from 'react-plaid-link';
import type { PlaidInstitution, PlaidLinkError } from 'react-plaid-link';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { Header } from '../components/Header.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { Empty } from '../components/Empty.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { Section } from '../components/Section.tsx';
import { DebtTermsSheet } from '../components/DebtTermsSheet.tsx';
import { ImportSheet } from '../components/ImportSheet.tsx';
import { fmt } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';

const isDebt = (a: { type?: string | null }) => a.type === 'credit' || a.type === 'loan';

const LINK_KEY = 'budget.pendingLink';

// Opens Plaid Link as soon as it's ready. Also handles coming back from a
// bank's own sign-in page (OAuth banks like Chase).
// What Plaid Link hands back, for POST /api/link/exchange.
interface LinkedBody {
  public_token: string | null;
  kind: string;
  institution: PlaidInstitution | null;
}

function PlaidLauncher({
  token,
  kind,
  receivedRedirectUri,
  onLinked,
  onExit,
}: {
  token: string;
  kind: string;
  receivedRedirectUri?: string;
  onLinked: (body: LinkedBody) => Promise<void>;
  onExit: (err: PlaidLinkError | null) => void;
}) {
  const { open, ready } = usePlaidLink({
    token,
    receivedRedirectUri,
    onSuccess: async (publicToken, metadata) => {
      try {
        sessionStorage.removeItem(LINK_KEY);
      } catch {
        /* ignore */
      }
      await onLinked({ public_token: publicToken, kind, institution: metadata.institution });
    },
    onExit: (err) => {
      try {
        sessionStorage.removeItem(LINK_KEY);
      } catch {
        /* ignore */
      }
      onExit(err);
    },
  });
  useEffect(() => {
    if (ready) open();
  }, [ready, open]);
  return null;
}

// A manual account, or the parts of a linked one the sheets show.
interface Account {
  account_id?: string;
  name?: string;
  type?: string;
  subtype?: string | null;
  manual_kind?: string;
  balance_current?: number | null;
  interest_rate?: number | null;
  min_payment?: number | null;
  note?: string | null;
  escrow_monthly?: number | null;
  payment_match?: string | null;
  address?: string | null;
  property_type?: string | null;
  auto_update?: boolean | number;
  mortgage_account_id?: string | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  square_footage?: number | null;
  value_error?: string | null;
}

// GET /api/items: a linked bank or brokerage.
type Item = {
  item_id: string;
  institution_name: string | null;
  kind: string;
  last_synced_at: string | null;
  last_error: string | null;
};

// GET /api/accounts: an account at a linked bank, or one added by hand.
type LinkedAccount = {
  account_id: string;
  item_id: string;
  name: string;
  mask: string | null;
  type: string | null;
  subtype: string | null;
  balance_current: number | null;
  interest_rate: number | null;
  min_payment: number | null;
  next_payment_due: string | null;
  terms_source: string | null;
};

// GET /api/manual-accounts: the accounts added by hand, the kinds you can add, and what a home can be.
type ManualAccounts = {
  kinds: { id: string; label: string; debt: boolean }[];
  accounts: (Account & {
    account_id: string;
    type: string | null;
    balance_current: number | null;
    updated_at: string;
  })[];
  property_types: string[];
  home_value_auto: boolean;
};

export default function Accounts({ navigate }: { navigate: Navigate }) {
  const items = useApi<Item[]>(() => api('/items'), []);
  const accounts = useApi<LinkedAccount[]>(() => api('/accounts'), []);
  const manual = useApi<ManualAccounts>(() => api('/manual-accounts'), []);
  const [editManual, setEditManual] = useState<Account | null>(null);
  const [editTerms, setEditTerms] = useState<ComponentProps<typeof DebtTermsSheet>['debt'] | null>(null);
  const [importing, setImporting] = useState(false);
  const [link, setLink] = useState<{ token: string; kind: string; receivedRedirectUri?: string } | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useError();
  const [busy, setBusy] = useState(false);

  const reloadAll = () => Promise.all([items.reload(), accounts.reload(), manual.reload()]);

  // Returning from an OAuth bank sign-in.
  useEffect(() => {
    if (!window.location.search.includes('oauth_state_id')) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(LINK_KEY) || 'null');
      if (saved) setLink({ ...saved, receivedRedirectUri: window.location.href });
    } catch {
      /* ignore */
    }
  }, []);

  const startLink = async (kind: string) => {
    setError(null);
    setBusy(true);
    try {
      const { link_token: token } = await api('/link/token', { method: 'POST', body: { kind } });
      try {
        sessionStorage.setItem(LINK_KEY, JSON.stringify({ token, kind }));
      } catch {
        /* ignore */
      }
      setLink({ token, kind });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const onLinked = async (body: LinkedBody) => {
    setLink(null);
    setStatus(
      body.kind === 'liabilities'
        ? 'Linking and pulling in your loan details…'
        : 'Linking and pulling in your transactions…',
    );
    try {
      const res = await api('/link/exchange', { method: 'POST', body });
      setStatus(res.sync?.error ? `Linked, but the first sync failed: ${res.sync.error}` : 'Linked.');
      if (window.location.search)
        window.history.replaceState(null, '', window.location.pathname + window.location.hash);
      await reloadAll();
    } catch (err) {
      setStatus('');
      setError(err);
    }
  };

  const syncNow = async () => {
    setBusy(true);
    setStatus('Syncing…');
    try {
      const res = await api('/sync', { method: 'POST' });
      const failed = Object.entries(res as Record<string, { error?: string }>).filter(([, r]) => r.error);
      setStatus(failed.length ? `Synced, with problems at ${failed.map(([n]) => n).join(', ')}.` : 'Up to date.');
      await reloadAll();
    } catch (err) {
      setStatus('');
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const unlink = async (item: { item_id: string; institution_name: string | null }) => {
    if (
      !window.confirm(
        `Unlink ${item.institution_name || 'this institution'}? Its transactions will be deleted from the app.`,
      )
    )
      return;
    try {
      await api(`/items/${item.item_id}`, { method: 'DELETE' });
      await reloadAll();
    } catch (err) {
      setError(err);
    }
  };

  const net = (list: { type: string | null; balance_current: number | null }[]) =>
    list.reduce((sum, a) => {
      if (a.balance_current == null) return sum;
      return sum + (isDebt(a) ? -a.balance_current : a.balance_current);
    }, 0);
  const total = net(accounts.data ?? []);
  // Bank accounts and cards, linked or added by you, can take transactions from a file.
  const importable = [...(accounts.data ?? []), ...(manual.data?.accounts ?? [])].filter(
    (a, i, all) =>
      (a.type === 'depository' || a.type === 'credit') && all.findIndex((b) => b.account_id === a.account_id) === i,
  );
  const manualSum = net(manual.data?.accounts ?? []);

  return (
    <>
      <Header title="Accounts">
        <button className="link" onClick={syncNow} disabled={busy}>
          Sync
        </button>
      </Header>
      {status && (
        <p className="note" role="status">
          {status}
        </p>
      )}
      <ErrorNote error={error || items.error || accounts.error} />

      {(accounts.data?.length ?? 0) > 0 && (
        <section className="card hero">
          <span className="label">Net across accounts</span>
          <strong>{fmt(total)}</strong>
        </section>
      )}

      {items.data?.length === 0 && !manual.data?.accounts.length && (
        <Empty>No accounts yet. Link one, or add one yourself.</Empty>
      )}

      {items.data?.map((item) => {
        const accts = (accounts.data ?? []).filter((a) => a.item_id === item.item_id);
        const sum = net(accts);
        return (
          <Section
            key={item.item_id}
            id={`accounts.${item.item_id}`}
            title={item.institution_name || 'Institution'}
            summary={accts.length ? <span className={sum < 0 ? 'neg' : undefined}>{fmt(sum)}</span> : null}
          >
            {item.last_error && (
              <p className="note error">
                {item.last_error.startsWith('ITEM_LOGIN_REQUIRED')
                  ? 'This bank needs you to sign in again. Unlink and link it again.'
                  : item.last_error}
              </p>
            )}
            <ul className="list tight">
              {accts.map((a) => {
                const row = (
                  <>
                    <div>
                      <span>{a.name}</span>
                      <span className="muted small">
                        {[
                          a.subtype,
                          a.mask && `••${a.mask}`,
                          isDebt(a) && (a.interest_rate != null ? `${a.interest_rate}% APR` : 'tap to add APR'),
                          a.terms_source === 'plaid' && 'from lender',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </div>
                    <strong className={isDebt(a) ? 'neg' : ''}>{fmt(a.balance_current)}</strong>
                  </>
                );
                return (
                  <li key={a.account_id}>
                    {isDebt(a) ? (
                      <button className="acct as-button" onClick={() => setEditTerms(a)}>
                        {row}
                      </button>
                    ) : (
                      <div className="acct">{row}</div>
                    )}
                  </li>
                );
              })}
            </ul>
            {item.kind === 'investments' && navigate && (
              <button className="link invest-link" onClick={() => navigate('insights', { view: 'invest' })}>
                See holdings in Invest{' '}
                <span className="link-arrow" aria-hidden="true">
                  ›
                </span>
              </button>
            )}
            <div className="row-head fold-foot">
              <p className="muted small">
                {item.last_synced_at
                  ? `Last synced ${new Date(item.last_synced_at.replace(' ', 'T') + 'Z').toLocaleString()}`
                  : 'Not synced yet'}
              </p>
              <button className="link danger" onClick={() => unlink(item)}>
                Unlink
              </button>
            </div>
          </Section>
        );
      })}

      <Section
        id="accounts.manual"
        title="Added by you"
        summary={
          manual.data?.accounts.length ? (
            <span className={manualSum < 0 ? 'neg' : undefined}>{fmt(manualSum)}</span>
          ) : null
        }
        action={
          <button className="link" onClick={() => setEditManual({})}>
            Add
          </button>
        }
      >
        {manual.data?.accounts.length === 0 && (
          <p className="muted small">
            Cash, a car or home, crypto, a personal loan: anything you can't link. You enter the balance and update it
            when it changes.
          </p>
        )}
        <ul className="list tight">
          {manual.data?.accounts.map((a) => {
            const kind = manual.data?.kinds.find((k) => k.id === a.manual_kind);
            return (
              <li key={a.account_id}>
                <button className="acct as-button" onClick={() => setEditManual(a)}>
                  <div>
                    <span>{a.name}</span>
                    <span className="muted small">
                      {[
                        kind?.label,
                        isDebt(a) && a.interest_rate != null && `${a.interest_rate}% APR`,
                        a.auto_update &&
                          manual.data?.home_value_auto &&
                          (a.value_error ? 'estimate failed, tap to check' : 'value updates monthly'),
                        `updated ${new Date(a.updated_at.replace(' ', 'T') + 'Z').toLocaleDateString()}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                  <strong className={isDebt(a) ? 'neg' : ''}>{fmt(a.balance_current)}</strong>
                </button>
              </li>
            );
          })}
        </ul>
      </Section>

      <section className="actions">
        <button className="primary" onClick={() => startLink('bank')} disabled={busy}>
          Link a bank or card
        </button>
        <button className="secondary" onClick={() => startLink('investments')} disabled={busy}>
          Link a brokerage (Robinhood)
        </button>
        <button className="secondary" onClick={() => startLink('liabilities')} disabled={busy}>
          Link a mortgage or loan lender
        </button>
        {importable.length > 0 && (
          <button className="secondary" onClick={() => setImporting(true)} disabled={busy}>
            Import transactions from a file
          </button>
        )}
      </section>
      {!importable.length && (manual.data || accounts.data) && (
        <p className="muted small">
          To import transactions from a bank file (CSV, OFX or QFX), first add the account under "Added by you" as a
          bank account or a credit card.
        </p>
      )}

      {editManual && manual.data && (
        <ManualSheet
          account={editManual}
          kinds={manual.data.kinds}
          propertyTypes={manual.data.property_types}
          autoAvailable={manual.data.home_value_auto}
          mortgages={(accounts.data ?? []).filter((a) => a.type === 'loan' && a.subtype === 'mortgage')}
          onClose={() => setEditManual(null)}
          onSaved={() => {
            setEditManual(null);
            reloadAll();
          }}
        />
      )}
      {editTerms && (
        <DebtTermsSheet
          debt={editTerms}
          onClose={() => setEditTerms(null)}
          onSaved={() => {
            setEditTerms(null);
            reloadAll();
          }}
        />
      )}

      {importing && (
        <ImportSheet
          accounts={importable.map((a) => ({
            account_id: a.account_id,
            name: a.name ?? '',
            mask: 'mask' in a ? a.mask : null,
          }))}
          onClose={() => setImporting(false)}
          onImported={(added) => {
            setImporting(false);
            setStatus(`Added ${added} transaction${added === 1 ? '' : 's'}.`);
            reloadAll();
          }}
        />
      )}

      {link && (
        <PlaidLauncher
          {...link}
          onLinked={onLinked}
          onExit={(err) => {
            setLink(null);
            if (err) setError(new Error(err.display_message || err.error_message || 'Linking was cancelled.'));
          }}
        />
      )}
    </>
  );
}

function ManualSheet({
  account,
  kinds,
  propertyTypes = [],
  autoAvailable,
  mortgages = [],
  onClose,
  onSaved,
}: {
  account: Account;
  kinds: { id: string; label: string; debt: boolean }[];
  propertyTypes?: string[];
  autoAvailable: boolean;
  mortgages?: { account_id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(account.name || '');
  const [kind, setKind] = useState(account.manual_kind || 'cash');
  const [balance, setBalance] = useState(account.balance_current != null ? String(account.balance_current) : '');
  const [rate, setRate] = useState(account.interest_rate ?? '');
  const [min, setMin] = useState(account.min_payment ?? '');
  const [note, setNote] = useState(account.note || '');
  const [escrow, setEscrow] = useState(account.escrow_monthly ?? '');
  const [match, setMatch] = useState(account.payment_match || '');
  const [address, setAddress] = useState(account.address || '');
  const [propertyType, setPropertyType] = useState(account.property_type || 'Single Family');
  // New homes start with automatic updates on when the server has a RentCast key.
  const [auto, setAuto] = useState(account.account_id ? Boolean(account.auto_update) : Boolean(autoAvailable));
  const [mortgageId, setMortgageId] = useState(account.mortgage_account_id || '');
  const [beds, setBeds] = useState(account.bedrooms ?? '');
  const [baths, setBaths] = useState(account.bathrooms ?? '');
  const [sqft, setSqft] = useState(account.square_footage ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();
  const debt = kinds.find((k) => k.id === kind)?.debt;
  const home = kind === 'property';
  // With automatic updates, the estimate fills in the value; you don't type it.
  const autoValue = Boolean(home && auto && autoAvailable && address.trim());

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const body = {
      name,
      kind,
      balance: Number(balance) || 0,
      note,
      ...(debt ? { interest_rate: rate, min_payment: min } : {}),
      ...(kind === 'mortgage' ? { escrow_monthly: escrow, payment_match: match } : {}),
      ...(home
        ? {
            address,
            property_type: propertyType,
            auto_update: auto && Boolean(address.trim()),
            mortgage_account_id: mortgageId,
            bedrooms: beds,
            bathrooms: baths,
            square_footage: sqft,
          }
        : {}),
    };
    setSaving(true);
    try {
      await api(
        account.account_id ? `/manual-accounts/${encodeURIComponent(account.account_id)}` : '/manual-accounts',
        { method: account.account_id ? 'PUT' : 'POST', body },
      );
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    // Only an account that's already saved has Remove.
    if (
      !account.account_id ||
      !window.confirm(`Remove ${account.name}? Any transactions imported into it are removed too.`)
    )
      return;
    try {
      await api(`/manual-accounts/${encodeURIComponent(account.account_id)}`, { method: 'DELETE' });
      onSaved();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <Sheet title={account.account_id ? (account.name ?? '') : 'Add an account'} onClose={onClose}>
      <form className="form" onSubmit={save}>
        <label htmlFor="m-kind">What is it?</label>
        <select id="m-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          <optgroup label="Something you own">
            {kinds
              .filter((k) => !k.debt)
              .map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
          </optgroup>
          <optgroup label="Something you owe">
            {kinds
              .filter((k) => k.debt)
              .map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
          </optgroup>
        </select>
        <label htmlFor="m-name">Name</label>
        <input
          id="m-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={debt ? 'e.g. Car loan' : 'e.g. 2019 Civic'}
          required
        />
        {home && (
          <>
            <label htmlFor="m-addr">Address</label>
            <input
              id="m-addr"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              autoComplete="street-address"
              placeholder="123 Main St, Denver, CO 80202"
            />
            <label htmlFor="m-ptype">Type of home</label>
            <select id="m-ptype" value={propertyType} onChange={(e) => setPropertyType(e.target.value)}>
              {propertyTypes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            {autoAvailable && (
              <>
                <div className="field-row">
                  <div>
                    <label htmlFor="m-beds">Bedrooms</label>
                    <input
                      id="m-beds"
                      inputMode="decimal"
                      value={beds}
                      onChange={(e) => setBeds(e.target.value.replace(/[^0-9.]/g, ''))}
                    />
                  </div>
                  <div>
                    <label htmlFor="m-baths">Bathrooms</label>
                    <input
                      id="m-baths"
                      inputMode="decimal"
                      value={baths}
                      onChange={(e) => setBaths(e.target.value.replace(/[^0-9.]/g, ''))}
                      placeholder="e.g. 2.5"
                    />
                  </div>
                </div>
                <label htmlFor="m-sqft">Square feet</label>
                <input
                  id="m-sqft"
                  inputMode="numeric"
                  value={sqft}
                  onChange={(e) => setSqft(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="Finished living space"
                />
                <p className="muted small">
                  Optional. Public records can be out of date (a finished basement or an addition), so these make the
                  estimate closer. Changing them gets a new estimate, which counts toward this month's lookups.
                </p>
              </>
            )}
            {autoAvailable ? (
              <label className="check">
                <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
                <span>Update the value automatically each month (RentCast estimate)</span>
              </label>
            ) : (
              <p className="muted small">
                Want the value to update itself? Add a free RentCast API key to the server (RENTCAST_API_KEY). Until
                then, type the value in.
              </p>
            )}
            {account.value_error && auto && <p className="note error">Last estimate failed: {account.value_error}</p>}
          </>
        )}
        <label htmlFor="m-bal">{debt ? 'How much you owe' : autoValue ? 'Estimated value' : "What it's worth"}</label>
        <div className="money-input">
          <span>$</span>
          <input
            id="m-bal"
            inputMode="decimal"
            value={balance}
            onChange={(e) => setBalance(e.target.value.replace(/[^0-9.]/g, ''))}
            required={!autoValue}
            disabled={autoValue}
            placeholder={autoValue ? 'Fills in when you save' : undefined}
          />
        </div>
        {autoValue && (
          <p className="muted small">Turn off automatic updates to type your own value, e.g. from an appraisal.</p>
        )}
        {home && mortgages.length > 0 && (
          <>
            <label htmlFor="m-mtg">Mortgage on this home</label>
            <select id="m-mtg" value={mortgageId} onChange={(e) => setMortgageId(e.target.value)}>
              <option value="">{mortgages.length === 1 ? `${mortgages[0].name} (automatic)` : 'Automatic'}</option>
              {mortgages.map((m) => (
                <option key={m.account_id} value={m.account_id}>
                  {m.name}
                </option>
              ))}
            </select>
          </>
        )}
        {debt && (
          <>
            <label htmlFor="m-rate">Interest rate (APR %)</label>
            <input
              id="m-rate"
              inputMode="decimal"
              value={rate}
              onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ''))}
              placeholder="e.g. 6.9"
            />
            <label htmlFor="m-min">Monthly payment</label>
            <div className="money-input">
              <span>$</span>
              <input
                id="m-min"
                inputMode="decimal"
                value={min}
                onChange={(e) => setMin(e.target.value.replace(/[^0-9.]/g, ''))}
              />
            </div>
          </>
        )}
        {kind === 'mortgage' && (
          <>
            <label htmlFor="m-escrow">Escrow part of the payment (taxes, insurance)</label>
            <div className="money-input">
              <span>$</span>
              <input
                id="m-escrow"
                inputMode="decimal"
                value={escrow}
                onChange={(e) => setEscrow(e.target.value.replace(/[^0-9.]/g, ''))}
                placeholder="On your statement; 0 if none"
              />
            </div>
            <label htmlFor="m-match">Payment shows up on your bank as (optional)</label>
            <input
              id="m-match"
              value={match}
              onChange={(e) => setMatch(e.target.value)}
              placeholder="e.g. ROCKET MORTGAGE"
            />
            <p className="muted small">
              You don't need to update this one. Each mortgage payment from your linked bank brings the balance down by
              its principal. If your lender can be linked, that's even better: use "Link a mortgage or loan lender"
              below.
            </p>
          </>
        )}
        <label htmlFor="m-note">Note (optional)</label>
        <input
          id="m-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={debt ? 'Lender, due date…' : 'Where the value comes from…'}
        />
        <p className="muted small">
          {debt ? 'Counts against your net worth and goes into the debt payoff plan.' : 'Counts toward your net worth.'}
          {kind === 'mortgage' || autoValue ? '' : ' Update the amount whenever it changes.'}
        </p>
        <ErrorNote error={error} />
        <button className="primary" disabled={saving}>
          Save
        </button>
        {account.account_id && (
          <button type="button" className="secondary danger" onClick={remove}>
            Remove
          </button>
        )}
      </form>
    </Sheet>
  );
}
