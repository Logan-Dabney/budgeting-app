import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { Header } from '../components/Header.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { Empty } from '../components/Empty.tsx';
import { Section } from '../components/Section.tsx';
import { Balance } from '../components/Balance.tsx';
import { fmt, isDebt, netBalance } from '../utils/format.ts';
import { accountActivityHref, accountsByBank, hasActivity, staleLabel } from '../utils/accounts.ts';
import type { SimplefinSetup } from '../../../shared/types/simplefin.ts';
import type { Item, LinkedAccount, ManualAccounts } from '../types/accounts.ts';
import { dayAndTime, shortDateFromTimestamp } from '../utils/dates.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';

const SETUP = 'settings/accounts';

// The Accounts tab: balances and net worth. Linking, unlinking and editing
// accounts is under Settings > Accounts (AccountSetup.tsx).
export default function Accounts({ navigate }: { navigate: Navigate }) {
  const items = useApi<Item[]>(() => api('/items'), []);
  const accounts = useApi<LinkedAccount[]>(() => api('/accounts'), []);
  const manual = useApi<ManualAccounts>(() => api('/manual-accounts'), []);
  const simplefin = useApi<SimplefinSetup>(() => api('/simplefin'), []);
  const [status, setStatus] = useState('');
  const [error, setError] = useError();
  const [busy, setBusy] = useState(false);

  const reloadAll = () => Promise.all([items.reload(), accounts.reload(), manual.reload(), simplefin.reload()]);

  const syncNow = async () => {
    setBusy(true);
    setError(null);
    setStatus('Syncing…');
    try {
      const res = await api('/sync', { method: 'POST' });
      const results = Object.entries(res as Record<string, { error?: string; skipped?: string }>);
      const failed = results.filter(([, r]) => r.error).map(([name]) => name);
      const skipped = results.flatMap(([, r]) => r.skipped ?? []);
      const synced = failed.length ? `Synced, with problems at ${failed.join(', ')}.` : 'Up to date.';
      setStatus([results.length > skipped.length || !skipped.length ? synced : '', ...skipped].join(' ').trim());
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
      {!loaded && !items.error && !manual.error && <LoadingRows label="Loading accounts" />}

      {Boolean(simplefin.data?.held_accounts?.length) && (
        <p className="note warn">
          SimpleFIN sent an account that may be one you already have.{' '}
          <a className="link" href={`#/${SETUP}?from=accounts`}>
            Say which it is
          </a>
        </p>
      )}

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

      {/* One connection covers all its banks, and its message names the one with a problem. */}
      {items.data
        ?.filter((item) => item.provider === 'simplefin' && item.last_error)
        .map((item) => (
          <p key={item.item_id} className="note error">
            {item.last_error}{' '}
            <a className="link" href={`#/${SETUP}?from=accounts`}>
              Fix it in Settings
            </a>
          </p>
        ))}

      {items.data?.map((item) => {
        const linked = (accounts.data ?? []).filter((a) => a.item_id === item.item_id);
        return accountsByBank(item, linked).map(({ name, accounts: accts }) => {
          const sum = netBalance(accts);
          return (
            <Section
              key={`${item.item_id}.${name}`}
              id={item.provider === 'simplefin' ? `accounts.${item.item_id}.${name}` : `accounts.${item.item_id}`}
              title={name}
              summary={accts.length ? <span className={sum < 0 ? 'neg' : undefined}>{fmt(sum)}</span> : null}
            >
              {item.last_error && item.provider !== 'simplefin' && (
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
                    <AccountRow href={linkedHref(a)}>
                      <div>
                        <span>{a.name}</span>
                        <span className="muted small">
                          {[
                            a.subtype,
                            a.mask && `••${a.mask}`,
                            isDebt(a) && a.interest_rate != null && `${a.interest_rate}% APR`,
                            staleLabel(a),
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
                {accts.length > 0 && accts.every(staleLabel)
                  ? 'Not updated in the last sync'
                  : item.last_synced_at
                    ? `Last synced ${dayAndTime(item.last_synced_at)}`
                    : 'Not synced yet'}
              </p>
            </Section>
          );
        });
      })}

      {(manual.data?.accounts.length ?? 0) > 0 && (
        <Section
          id="accounts.manual"
          title="Added by hand"
          summary={<span className={manualSum < 0 ? 'neg' : undefined}>{fmt(manualSum)}</span>}
        >
          <ul className="list tight">
            {manual.data?.accounts.map((a) => (
              <li key={a.account_id}>
                <AccountRow href={editHref(a.account_id)}>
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

const editHref = (id: string) => `#/${SETUP}?from=accounts&edit=${encodeURIComponent(id)}`;

// Where a linked account's row leads: a bank account or card to its transactions, a brokerage to its
// holdings, a loan to its terms. Settings › Accounts edits the rest of them.
function linkedHref(a: LinkedAccount): string | null {
  if (hasActivity(a)) return accountActivityHref(a.account_id);
  if (isDebt(a) || a.provider === 'simplefin') return editHref(a.account_id);
  return a.type === 'investment' ? '#/insights?view=invest' : null;
}

function AccountRow({ href, children }: { href: string | null; children: ReactNode }) {
  if (!href) return <div className="acct">{children}</div>;
  return (
    <a className="acct as-button" href={href}>
      {children}
    </a>
  );
}
