import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { Header } from '../components/Header.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { Empty } from '../components/Empty.tsx';
import { Section } from '../components/Section.tsx';
import { fmt } from '../utils/format.ts';
import { dayAndTime, shortDateFromTimestamp } from '../utils/dates.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';

// GET /api/items: a linked bank or brokerage.
export type Item = {
  item_id: string;
  institution_name: string | null;
  kind: string;
  last_synced_at: string | null;
  last_error: string | null;
};

// GET /api/accounts: an account at a linked bank, or one added by hand.
export type LinkedAccount = {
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

// A manual account, or the parts of a linked one the sheets show.
export interface Account {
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

// GET /api/manual-accounts: the accounts added by hand, the kinds you can add, and what a home can be.
export type ManualAccounts = {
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

export const isDebt = (a: { type?: string | null }) => a.type === 'credit' || a.type === 'loan';

// What a list of accounts adds up to: what you have, less what you owe.
export const netBalance = (list: { type: string | null; balance_current: number | null }[]) =>
  list.reduce((sum, a) => {
    if (a.balance_current == null) return sum;
    return sum + (isDebt(a) ? -a.balance_current : a.balance_current);
  }, 0);

const SETUP = 'settings/accounts';

// The Accounts tab: balances and net worth. Linking, unlinking and editing
// accounts is under Settings > Accounts (AccountSetup.tsx).
export default function Accounts({ navigate }: { navigate: Navigate }) {
  const items = useApi<Item[]>(() => api('/items'), []);
  const accounts = useApi<LinkedAccount[]>(() => api('/accounts'), []);
  const manual = useApi<ManualAccounts>(() => api('/manual-accounts'), []);
  const [status, setStatus] = useState('');
  const [error, setError] = useError();
  const [busy, setBusy] = useState(false);

  const reloadAll = () => Promise.all([items.reload(), accounts.reload(), manual.reload()]);

  const syncNow = async () => {
    setBusy(true);
    setError(null);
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

  const total = netBalance(accounts.data ?? []);
  const manualSum = netBalance(manual.data?.accounts ?? []);
  const loaded = items.data && manual.data;
  const none = loaded && items.data?.length === 0 && !manual.data?.accounts.length;

  return (
    <>
      <Header title="Accounts">
        {!none && (
          <button className="header-btn" onClick={syncNow} disabled={busy} aria-label="Sync now">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 11a8 8 0 00-14.3-4.9L4 8m0-4v4h4M4 13a8 8 0 0014.3 4.9L20 16m0 4v-4h-4" />
            </svg>
          </button>
        )}
      </Header>
      {status && (
        <p className="note" role="status">
          {status}
        </p>
      )}
      <ErrorNote error={error} />
      <ErrorNote error={items.error || accounts.error || manual.error} onRetry={reloadAll} />
      {!loaded && !items.error && !manual.error && <p className="muted small">Loading…</p>}

      {(accounts.data?.length ?? 0) > 0 && (
        <section className="card hero">
          <span className="label">Net across accounts</span>
          <strong>{fmt(total)}</strong>
        </section>
      )}

      {loaded && !none && (
        <a className="card settings-row" href={`#/${SETUP}?from=accounts`}>
          <span>
            <strong>Link, unlink or edit accounts</strong>
            <span className="muted small">Update a balance or an APR, or import a bank file, in Settings</span>
          </span>
          <svg className="row-chevron" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 6l6 6-6 6" />
          </svg>
        </a>
      )}

      {none && (
        <>
          <Empty>No accounts yet. Link your bank, or add an account yourself, and its balance shows here.</Empty>
          <section className="actions">
            <button className="primary" onClick={() => navigate(SETUP, { from: 'accounts' })}>
              Link an account
            </button>
          </section>
        </>
      )}

      {items.data?.map((item) => {
        const accts = (accounts.data ?? []).filter((a) => a.item_id === item.item_id);
        const sum = netBalance(accts);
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
                  ? 'This bank needs you to sign in again.'
                  : item.last_error}{' '}
                <a className="link" href={`#/${SETUP}?from=accounts`}>
                  Fix it in Settings
                </a>
              </p>
            )}
            <ul className="list tight">
              {accts.map((a) => (
                <li key={a.account_id}>
                  <AccountRow id={isDebt(a) ? a.account_id : null}>
                    <div>
                      <span>{a.name}</span>
                      <span className="muted small">
                        {[
                          a.subtype,
                          a.mask && `••${a.mask}`,
                          isDebt(a) && a.interest_rate != null && `${a.interest_rate}% APR`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </div>
                    <Balance account={a} />
                  </AccountRow>
                </li>
              ))}
            </ul>
            {item.kind === 'investments' && (
              <button className="link invest-link" onClick={() => navigate('insights', { view: 'invest' })}>
                See holdings in Invest{' '}
                <span className="link-arrow" aria-hidden="true">
                  ›
                </span>
              </button>
            )}
            <p className="muted small fold-foot">
              {item.last_synced_at ? `Last synced ${dayAndTime(item.last_synced_at)}` : 'Not synced yet'}
            </p>
          </Section>
        );
      })}

      {(manual.data?.accounts.length ?? 0) > 0 && (
        <Section
          id="accounts.manual"
          title="Added by you"
          summary={<span className={manualSum < 0 ? 'neg' : undefined}>{fmt(manualSum)}</span>}
        >
          <ul className="list tight">
            {manual.data?.accounts.map((a) => (
              <li key={a.account_id}>
                <AccountRow id={a.account_id}>
                  <div>
                    <span>{a.name}</span>
                    <span className="muted small">
                      {manual.data?.kinds.find((k) => k.id === a.manual_kind)?.label} · updated{' '}
                      {shortDateFromTimestamp(a.updated_at)}
                    </span>
                  </div>
                  <Balance account={a} />
                </AccountRow>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

// What you owe shows as a negative amount, as the totals do, so it doesn't rely on red alone.
export function Balance({ account }: { account: { type?: string | null; balance_current?: number | null } }) {
  if (!isDebt(account)) return <strong>{fmt(account.balance_current)}</strong>;
  return (
    <strong className="neg" aria-label={`${fmt(account.balance_current)} owed`}>
      {fmt(-(account.balance_current ?? 0) || 0)}
    </strong>
  );
}

// An account you can edit (a card or loan, or one you added) opens its sheet in Settings › Accounts.
function AccountRow({ id, children }: { id: string | null; children: ReactNode }) {
  if (!id) return <div className="acct">{children}</div>;
  return (
    <a className="acct as-button" href={`#/${SETUP}?from=accounts&edit=${encodeURIComponent(id)}`}>
      {children}
    </a>
  );
}
