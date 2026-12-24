import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { Header } from '../components/Header.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { Empty } from '../components/Empty.tsx';
import { Section } from '../components/Section.tsx';
import { WhoseFilter } from '../components/WhoseFilter.tsx';
import { WhoseTag } from '../components/WhoseTag.tsx';
import { Balance } from '../components/Balance.tsx';
import { fmt, isDebt, netBalance } from '../utils/format.ts';
import { accountsByBank, hasSheet, staleLabel } from '../utils/accounts.ts';
import type { SimplefinSetup } from '../../../shared/types/simplefin.ts';
import type { Item, LinkedAccount, ManualAccounts } from '../types/accounts.ts';
import { dayAndTime, shortDateFromTimestamp } from '../utils/dates.ts';
import { useApi } from '../hooks/useApi.ts';
import { isWhose, useWhose, useWhoseFilter } from '../hooks/useWhose.ts';
import { useError } from '../hooks/useError.ts';

const SETUP = 'settings/accounts';

// The Accounts tab: balances and net worth. Linking, unlinking and editing
// accounts is under Settings > Accounts (AccountSetup.tsx).
// params: whose=ours or a person's id shows only their accounts.
export default function Accounts({ navigate, params }: { navigate: Navigate; params: URLSearchParams }) {
  const { whose, whoseWord } = useWhoseFilter(params);
  const severalPeople = useWhose().length > 0;
  // The filter goes along, so the way back shows the same accounts.
  const setupHref = `#/${SETUP}?from=accounts${whose ? `&whose=${whose}` : ''}`;
  const editHref = (accountId: string) => `${setupHref}&edit=${encodeURIComponent(accountId)}`;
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

  const shown = (accounts.data ?? []).filter((a) => isWhose(whose, a.person_id));
  const shownManual = (manual.data?.accounts ?? []).filter((a) => isWhose(whose, a.person_id));
  const total = netBalance(shown);
  const privateTotal = netBalance(shown.filter((a) => a.private_from));
  const manualSum = netBalance(shownManual);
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
          <a className="link" href={setupHref}>
            Say which it is
          </a>
        </p>
      )}

      {loaded && !none && (
        <WhoseFilter
          value={whose}
          onChange={(value) => navigate('accounts', value ? { whose: value } : undefined, { replace: true })}
        />
      )}

      {shown.length > 0 && (
        <section className="card hero">
          <span className="label">{whose ? `Net across ${whoseWord} accounts` : 'Net across accounts'}</span>
          <strong>{fmt(total)}</strong>
          {privateTotal !== 0 && (
            <span className="muted small">
              Includes {fmt(privateTotal)} in accounts only you see. Net worth and the budget leave those out.
            </span>
          )}
        </section>
      )}

      {loaded && !none && (
        <a className="card settings-row" href={setupHref}>
          <span>
            <strong>Link, unlink or edit accounts</strong>
            <span className="muted small">
              {severalPeople ? 'Say whose each one is and who sees it, update' : 'Update'} a balance or an APR, or
              import a bank file, in Settings
            </span>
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

      {loaded && whose && accounts.data && !shown.length && !shownManual.length && (
        <Empty>
          No accounts here yet. Say whose each one is in <a href={setupHref}>Settings › Accounts</a>.
        </Empty>
      )}

      {/* One connection covers all its banks, and its message names the one with a problem. */}
      {items.data
        ?.filter((item) => item.provider === 'simplefin' && item.last_error)
        .map((item) => (
          <p key={item.item_id} className="note error">
            {item.last_error}{' '}
            <a className="link" href={setupHref}>
              Fix it in Settings
            </a>
          </p>
        ))}

      {items.data?.map((item) => {
        const linked = shown.filter((a) => a.item_id === item.item_id);
        // Filtered: only the banks with an account of theirs.
        if (whose && !linked.length) return null;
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
                  <a className="link" href={setupHref}>
                    Fix it in Settings
                  </a>
                </p>
              )}
              <ul className="list tight">
                {accts.map((a) => (
                  <li key={a.account_id}>
                    <AccountRow href={hasSheet(a, severalPeople) ? editHref(a.account_id) : null}>
                      <div>
                        <span className="acct-name">
                          {a.name} <WhoseTag personId={a.person_id} onlyYou={Boolean(a.private_from)} />
                        </span>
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

      {shownManual.length > 0 && (
        <Section
          id="accounts.manual"
          title="Added by hand"
          summary={<span className={manualSum < 0 ? 'neg' : undefined}>{fmt(manualSum)}</span>}
        >
          <ul className="list tight">
            {shownManual.map((a) => (
              <li key={a.account_id}>
                <AccountRow href={editHref(a.account_id)}>
                  <div>
                    <span className="acct-name">
                      {a.name} <WhoseTag personId={a.person_id} onlyYou={Boolean(a.private_from)} />
                    </span>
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

// An account you can edit (a card or loan, or one you added) opens its sheet in Settings › Accounts.
function AccountRow({ href, children }: { href: string | null; children: ReactNode }) {
  if (!href) return <div className="acct">{children}</div>;
  return (
    <a className="acct as-button" href={href}>
      {children}
    </a>
  );
}
