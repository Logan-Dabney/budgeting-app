import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ComponentProps, FormEvent } from 'react';
import { usePlaidLink } from 'react-plaid-link';
import type { PlaidInstitution, PlaidLinkError } from 'react-plaid-link';
import type { Navigate } from '../App.tsx';
import { saveAccountPeople } from '../api/accounts.ts';
import { api, ApiError } from '../api/client.ts';
import { Header } from '../components/Header.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { Empty } from '../components/Empty.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { Section } from '../components/Section.tsx';
import { AccountPeopleFields, getAccountPeople } from '../components/AccountPeopleFields.tsx';
import { AccountSheet } from '../components/AccountSheet.tsx';
import { DebtTermsSheet } from '../components/DebtTermsSheet.tsx';
import { HeldAccountCard } from '../components/HeldAccountCard.tsx';
import { SimplefinAccountSheet } from '../components/SimplefinAccountSheet.tsx';
import { SimplefinLinkSheet } from '../components/SimplefinLinkSheet.tsx';
import { WhoseTag } from '../components/WhoseTag.tsx';
import { LinkAudienceSheet } from '../components/LinkAudienceSheet.tsx';
import { ImportSheet } from '../components/ImportSheet.tsx';
import { dayAndTime, shortDateFromTimestamp } from '../utils/dates.ts';
import { Balance } from '../components/Balance.tsx';
import { fmt, isDebt, plural } from '../utils/format.ts';
import { accountsByBank, hasSheet, staleLabel } from '../utils/accounts.ts';
import type { SimplefinSetup } from '../../../shared/types/simplefin.ts';
import type { Account, Item, LinkedAccount, ManualAccounts } from '../types/accounts.ts';
import { PeopleContext, useIsMine, useIsOwner } from '../hooks/usePerson.ts';
import { useWhose } from '../hooks/useWhose.ts';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';
import { INSIGHT_VIEWS, SIMPLEFIN_URL } from '../constants.ts';

const LINK_KEY = 'budget.pendingLink';

// Opens Plaid Link as soon as it's ready. Also handles coming back from a
// bank's own sign-in page (OAuth banks like Chase).
// What Plaid Link hands back, for POST /api/link/exchange.
interface LinkedBody {
  public_token: string | null;
  kind: string;
  /** Only you see its accounts. */
  only_me: boolean;
  institution: PlaidInstitution | null;
}

function PlaidLauncher({
  token,
  kind,
  onlyMe = false,
  receivedRedirectUri,
  onLinked,
  onExit,
}: {
  token: string;
  kind: string;
  onlyMe?: boolean;
  receivedRedirectUri?: string;
  onLinked: (body: LinkedBody) => Promise<void>;
  onExit: (err: PlaidLinkError | null) => void;
}) {
  const { open, ready } = usePlaidLink({
    token,
    receivedRedirectUri,
    onSuccess: async (publicToken, metadata) => {
      endLink();
      await onLinked({ public_token: publicToken, kind, only_me: onlyMe, institution: metadata.institution });
    },
    onExit: (err) => {
      endLink();
      onExit(err);
    },
  });
  useEffect(() => {
    if (ready) open();
  }, [ready, open]);
  return null;
}

// Linking is over, however it ended: forget it, and take the bank's return out of the address, so
// opening this screen again doesn't look like another return.
function endLink() {
  try {
    sessionStorage.removeItem(LINK_KEY);
  } catch {
    /* ignore */
  }
  if (window.location.search) window.history.replaceState(null, '', window.location.pathname + window.location.hash);
}

// Where the back link goes: from=accounts or budget back to that tab (whose= is the filter Accounts had), from=insights back to the
// Insights view named by back= (one of INSIGHT_VIEWS), and otherwise to Settings.
export function backLink(params: URLSearchParams): { href: string; label: string } {
  const from = params.get('from');
  if (from === 'accounts') {
    const whose = params.get('whose');
    return { href: `#/accounts${whose ? `?whose=${encodeURIComponent(whose)}` : ''}`, label: 'Accounts' };
  }
  if (from === 'budget') return { href: '#/budget', label: 'Budget' };
  if (from === 'insights') {
    const view = INSIGHT_VIEWS.find((v) => v.id === params.get('back') && v.id !== 'overview');
    return { href: view ? `#/insights?view=${view.id}` : '#/insights', label: 'Insights' };
  }
  return { href: '#/settings', label: 'Settings' };
}

// Settings > Accounts: linking and unlinking banks, adding accounts by hand,
// editing account details and importing a bank file. The Accounts tab only shows balances.
// params: edit=<account id> opens that account's sheet; from (and back or whose) set the back link (backLink).
export default function AccountSetup({ navigate, params }: { navigate: Navigate; params: URLSearchParams }) {
  const isOwner = useIsOwner();
  const isMine = useIsMine();
  const people = useContext(PeopleContext);
  // With several people, every account opens a sheet: whose it is and who sees it can be said there.
  const severalPeople = useWhose().length > 0;
  const items = useApi<Item[]>(() => api('/items'), []);
  const accounts = useApi<LinkedAccount[]>(() => api('/accounts'), []);
  const manual = useApi<ManualAccounts>(() => api('/manual-accounts'), []);
  const simplefin = useApi<SimplefinSetup>(() => api('/simplefin'), []);
  const [linkingSimplefin, setLinkingSimplefin] = useState(false);
  const [editSimplefin, setEditSimplefin] = useState<LinkedAccount | null>(null);
  const [editManual, setEditManual] = useState<Account | null>(null);
  const [editTerms, setEditTerms] = useState<ComponentProps<typeof DebtTermsSheet>['debt'] | null>(null);
  const [editPlain, setEditPlain] = useState<LinkedAccount | null>(null);
  const [importing, setImporting] = useState(false);
  const [link, setLink] = useState<{
    token: string;
    kind: string;
    onlyMe: boolean;
    receivedRedirectUri?: string;
  } | null>(null);
  // What is about to be linked, while the sheet asks who sees it.
  const [asking, setAsking] = useState<string | null>(null);
  // How linking, unlinking or importing went. A new object each time, so the same words show again.
  const [status, setStatus] = useState<{ text: string } | null>(null);
  const [error, setError] = useError();
  // The buttons are far below the messages, and what had focus can be gone (a sheet, a button), so
  // each new message is brought into view and takes the focus. In an effect, so it comes after a
  // closing sheet has handed the focus back.
  const messages = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!status && !error) return;
    messages.current?.scrollIntoView({ block: 'center' });
    messages.current?.focus({ preventScroll: true });
  }, [status, error]);
  const [busy, setBusy] = useState(false);

  const openLinked = useCallback((a: LinkedAccount) => {
    if (a.provider === 'simplefin') setEditSimplefin(a);
    else if (isDebt(a)) setEditTerms(a);
    else setEditPlain(a);
  }, []);

  // A tap on an account on the Accounts tab opens its sheet here, once the lists are in.
  const editId = params.get('edit');
  const opened = useRef(false);
  useEffect(() => {
    if (!editId || opened.current || !manual.data || !accounts.data) return;
    const own = manual.data.accounts.find((a) => a.account_id === editId);
    const linked = accounts.data.find((a) => a.account_id === editId);
    // Who uses the app can come in after the lists: until then this one has no sheet.
    if (!own && linked && !hasSheet(linked, severalPeople)) return;
    opened.current = true;
    if (own) setEditManual(own);
    else if (linked) openLinked(linked);
  }, [editId, manual.data, accounts.data, severalPeople, openLinked]);
  const back = backLink(params);

  const reloadAll = () => Promise.all([items.reload(), accounts.reload(), manual.reload(), simplefin.reload()]);

  // Returning from an OAuth bank sign-in.
  useEffect(() => {
    if (!window.location.search.includes('oauth_state_id')) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(LINK_KEY) || 'null');
      if (saved) return setLink({ ...saved, receivedRedirectUri: window.location.href });
    } catch {
      /* ignore */
    }
    // The bank came back to another browser or address than the one linking started in.
    endLink();
    setError(
      new Error(
        'Your bank signed you in, but came back to a different place than you started from, so nothing was linked. Link it again from here. Your return address has to be the address you open the app at.',
      ),
    );
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const askOrLink = (kind: string) => (severalPeople ? setAsking(kind) : startLink(kind, false));

  const startLink = async (kind: string, onlyMe: boolean) => {
    setStatus(null);
    setError(null);
    setBusy(true);
    try {
      const { link_token: token } = await api('/link/token', { method: 'POST', body: { kind } });
      try {
        sessionStorage.setItem(LINK_KEY, JSON.stringify({ token, kind, onlyMe }));
      } catch {
        /* ignore */
      }
      setLink({ token, kind, onlyMe });
    } catch (err) {
      // Plaid checks the return address on every link, whichever bank it is for.
      const refused = err instanceof ApiError && /redirect uri/i.test(err.message);
      setError(
        refused
          ? new Error(
              'Plaid doesn’t know your return address yet, so no bank can be linked. Add it in Plaid’s dashboard under Allowed redirect URIs, or clear it in Settings > Keys and services.',
            )
          : err,
      );
    } finally {
      setBusy(false);
    }
  };

  const onLinked = async (body: LinkedBody) => {
    setLink(null);
    setStatus({
      text:
        body.kind === 'liabilities'
          ? 'Linking and pulling in your loan details…'
          : 'Linking and pulling in your transactions…',
    });
    try {
      const res = await api('/link/exchange', { method: 'POST', body });
      setStatus({ text: res.sync?.error ? `Linked, but the first sync failed: ${res.sync.error}` : 'Linked.' });
      await reloadAll();
    } catch (err) {
      setStatus(null);
      setError(err);
    }
  };

  const unlink = async (item: Item) => {
    const question =
      item.provider === 'simplefin'
        ? 'Unlink SimpleFIN? Every bank linked through it goes, and their transactions are deleted from the app. To end its access too, remove this app’s connection on SimpleFIN’s site.'
        : `Unlink ${item.institution_name || 'this institution'}? Its transactions will be deleted from the app.`;
    if (!window.confirm(question)) return;
    setError(null);
    try {
      try {
        await api(`/items/${item.item_id}`, { method: 'DELETE' });
      } catch (err) {
        // Plaid couldn't be told (its keys changed or are missing, say): offer to remove it here alone.
        if (item.provider === 'simplefin' || !(err instanceof ApiError) || err.status < 500) throw err;
        const alone = `Plaid couldn't be told: ${err.message}\n\nRemove it from the app anyway? It stays connected at Plaid until you disconnect it at my.plaid.com.`;
        if (!window.confirm(alone)) throw err;
        await api(`/items/${item.item_id}?here_only=true`, { method: 'DELETE' });
      }
      await reloadAll();
    } catch (err) {
      setError(err);
    }
  };

  const hasSimplefin = items.data?.some((i) => i.provider === 'simplefin');

  // Bank accounts and cards, linked or added by you, can take transactions from a file.
  const importable = [...(accounts.data ?? []), ...(manual.data?.accounts ?? [])].filter(
    (a, i, all) =>
      (a.type === 'depository' || a.type === 'credit') && all.findIndex((b) => b.account_id === a.account_id) === i,
  );

  return (
    <>
      <Header title="Manage accounts" back={back} />
      <div ref={messages} className="messages" tabIndex={-1}>
        {status && (
          <p className="note" role="status">
            {status.text}
          </p>
        )}
        <ErrorNote error={error} />
      </div>
      <ErrorNote error={items.error || accounts.error || manual.error || simplefin.error} onRetry={reloadAll} />
      <p className="muted small">
        Link a bank, card or brokerage, or add an account yourself.{' '}
        {severalPeople
          ? 'Tap an account to edit it, or to say whose it is and who sees it.'
          : 'Tap a card, a loan, a SimpleFIN account or an account you added to edit it.'}{' '}
        Balances and net worth are on the Accounts tab.
      </p>

      {(!items.data || !manual.data) && !items.error && !manual.error && <LoadingRows label="Loading accounts" />}
      {items.data?.length === 0 && manual.data?.accounts.length === 0 && (
        <Empty>No accounts yet. Link one, or add one yourself.</Empty>
      )}

      {simplefin.data?.held_accounts?.map((h) => (
        <HeldAccountCard
          key={h.held_id}
          account={h}
          onAnswered={(message) => {
            setStatus({ text: message });
            reloadAll();
          }}
        />
      ))}

      {items.data?.map((item) => {
        const accts = (accounts.data ?? []).filter((a) => a.item_id === item.item_id);
        return (
          <Section key={item.item_id} id={`setup.${item.item_id}`} title={item.institution_name || 'Institution'}>
            {item.last_error && (
              <p className="note error">
                {item.last_error.startsWith('ITEM_LOGIN_REQUIRED')
                  ? isMine(item.linked_by)
                    ? 'This bank needs you to sign in again. Unlinking it and linking it again fixes that, but unlinking deletes its transactions from the app first.'
                    : `This bank needs signing in to again. ${people.find((p) => p.id === item.linked_by)?.name ?? 'Whoever linked it'} can do that by unlinking it and linking it again.`
                  : item.last_error}
              </p>
            )}
            {item.last_error && item.provider === 'simplefin' && (
              <div className="simplefin-fix">
                <a className="link" href={SIMPLEFIN_URL} target="_blank" rel="noreferrer">
                  Open SimpleFIN’s site
                </a>
                {isOwner && (
                  <button className="link" onClick={() => setLinkingSimplefin(true)}>
                    Paste a new setup token
                  </button>
                )}
              </div>
            )}
            {accountsByBank(item, accts).map((bank) => (
              <div key={bank.name}>
                {item.provider === 'simplefin' && <h3 className="bank-name">{bank.name}</h3>}
                <ul className="list tight">
                  {bank.accounts.map((a) => {
                    const row = (
                      <>
                        <div>
                          <span className="acct-name">
                            {a.name} <WhoseTag personId={a.person_id} onlyYou={Boolean(a.private_from)} />
                          </span>
                          <span className="muted small">
                            {[
                              a.subtype,
                              a.mask && `••${a.mask}`,
                              isDebt(a) && (a.interest_rate != null ? `${a.interest_rate}% APR` : 'tap to add APR'),
                              a.terms_source === 'plaid' && 'from lender',
                              staleLabel(a),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </div>
                        <Balance account={a} />
                      </>
                    );
                    return (
                      <li key={a.account_id}>
                        {hasSheet(a, severalPeople) ? (
                          <button className="acct as-button" onClick={() => openLinked(a)}>
                            {row}
                          </button>
                        ) : (
                          <div className="acct">{row}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {item.provider === 'simplefin' && (
              <p className="muted small">
                Tap an account to say what it is. To add a bank, connect it on{' '}
                <a href={SIMPLEFIN_URL} target="_blank" rel="noreferrer">
                  SimpleFIN’s site
                </a>
                . It shows here after the next sync, or tap Sync on the Accounts tab.
              </p>
            )}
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
                {item.last_synced_at ? `Last synced ${dayAndTime(item.last_synced_at)}` : 'Not synced yet'}
              </p>
              {isMine(item.linked_by) && (
                <button className="link danger" onClick={() => unlink(item)}>
                  Unlink
                </button>
              )}
            </div>
          </Section>
        );
      })}

      <Section
        id="setup.manual"
        title="Added by hand"
        action={
          <button className="link add-btn" onClick={() => setEditManual({})}>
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
                    <span className="acct-name">
                      {a.name} <WhoseTag personId={a.person_id} onlyYou={Boolean(a.private_from)} />
                    </span>
                    <span className="muted small">
                      {[
                        kind?.label,
                        isDebt(a) && a.interest_rate != null && `${a.interest_rate}% APR`,
                        a.auto_update &&
                          manual.data?.home_value_auto &&
                          (a.value_error ? 'estimate failed, tap to check' : 'value updates monthly'),
                        `updated ${shortDateFromTimestamp(a.updated_at)}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                  <Balance account={a} />
                </button>
              </li>
            );
          })}
        </ul>
      </Section>

      <section className="actions">
        <button className="primary" onClick={() => askOrLink('bank')} disabled={busy}>
          Link a bank or card
        </button>
        <button className="secondary" onClick={() => askOrLink('investments')} disabled={busy}>
          Link a brokerage (Robinhood)
        </button>
        <button className="secondary" onClick={() => askOrLink('liabilities')} disabled={busy}>
          Link a mortgage or loan lender
        </button>
        {isOwner && items.data && !hasSimplefin && (
          <button className="secondary" onClick={() => setLinkingSimplefin(true)} disabled={busy}>
            Bank not listed? Link with SimpleFIN
          </button>
        )}
        {importable.length > 0 && (
          <button className="secondary" onClick={() => setImporting(true)} disabled={busy}>
            Import transactions from a file
          </button>
        )}
      </section>
      {!importable.length && (manual.data || accounts.data) && (
        <p className="muted small">
          To import transactions from a bank file (CSV, OFX or QFX), first add the account under "Added by hand" as a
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

      {editPlain && (
        <AccountSheet
          account={editPlain}
          onClose={() => setEditPlain(null)}
          onSaved={() => {
            setEditPlain(null);
            reloadAll();
          }}
        >
          <dl className="facts">
            <div>
              <dt>Balance</dt>
              <dd>{fmt(editPlain.balance_current)}</dd>
            </div>
          </dl>
        </AccountSheet>
      )}

      {asking && (
        <LinkAudienceSheet
          kind={asking}
          busy={busy}
          onClose={() => setAsking(null)}
          onContinue={async (onlyMe) => {
            await startLink(asking, onlyMe);
            setAsking(null);
          }}
        />
      )}
      {linkingSimplefin && (
        <SimplefinLinkSheet
          again={Boolean(hasSimplefin)}
          onClose={() => setLinkingSimplefin(false)}
          onLinked={(message) => {
            setLinkingSimplefin(false);
            setStatus({ text: message });
            reloadAll();
          }}
        />
      )}
      {editSimplefin && simplefin.data && (
        <SimplefinAccountSheet
          account={editSimplefin}
          kinds={simplefin.data.kinds}
          mayBeBack={simplefin.data.held_accounts.some((h) =>
            h.choices.some((c) => c.account_id === editSimplefin.account_id),
          )}
          onClose={() => setEditSimplefin(null)}
          onSaved={() => {
            setEditSimplefin(null);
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
            setStatus({ text: `Added ${plural(added, 'transaction')}.` });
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
  autoAvailable: hasLookups,
  mortgages: allMortgages = [],
  onClose,
  onSaved,
}: {
  account: Account;
  kinds: { id: string; label: string; debt: boolean }[];
  propertyTypes?: string[];
  autoAvailable: boolean;
  mortgages?: { account_id: string; name: string; private_from?: string | null }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const isOwner = useIsOwner();
  const [name, setName] = useState(account.name || '');
  const [kind, setKind] = useState(account.manual_kind || 'cash');
  const [balance, setBalance] = useState(account.balance_current != null ? String(account.balance_current) : '');
  const [rate, setRate] = useState(account.interest_rate ?? '');
  const [min, setMin] = useState(account.min_payment ?? '');
  const [note, setNote] = useState(account.note || '');
  const [people, setPeople] = useState(getAccountPeople(account));
  // A home and its mortgage are both everyone's or both private.
  const mortgages = allMortgages.filter((m) => Boolean(m.private_from) === people.onlyMe);
  const [escrow, setEscrow] = useState(account.escrow_monthly ?? '');
  const [match, setMatch] = useState(account.payment_match || '');
  const [address, setAddress] = useState(account.address || '');
  const [propertyType, setPropertyType] = useState(account.property_type || 'Single Family');
  // New homes start with automatic updates on when the server has a RentCast key.
  const [auto, setAuto] = useState(account.account_id ? Boolean(account.auto_update) : Boolean(hasLookups));
  const [mortgageId, setMortgageId] = useState(account.mortgage_account_id || '');
  const [beds, setBeds] = useState(account.bedrooms ?? '');
  const [baths, setBaths] = useState(account.bathrooms ?? '');
  const [sqft, setSqft] = useState(account.square_footage ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();
  // A new account that was saved, when saying whose it is failed: Save again must not add a second one.
  const [savedId, setSavedId] = useState(account.account_id);
  const debt = kinds.find((k) => k.id === kind)?.debt;
  const home = kind === 'property';
  // A private home gets none: how many lookups are left this month is everyone's to see.
  const autoAvailable = hasLookups && !people.onlyMe;
  // With automatic updates, the estimate fills in the value; you don't type it.
  const autoValue = Boolean(home && auto && autoAvailable && address.trim());

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const body = {
      name,
      kind,
      balance: Number(balance) || 0,
      note,
      // For one that is there already, saveAccountPeople changes it.
      ...(savedId ? {} : { only_me: people.onlyMe }),
      ...(debt ? { interest_rate: rate, min_payment: min } : {}),
      ...(kind === 'mortgage' ? { escrow_monthly: escrow, payment_match: match } : {}),
      ...(home
        ? {
            address,
            property_type: propertyType,
            auto_update: auto && Boolean(address.trim()),
            mortgage_account_id: mortgages.some((m) => m.account_id === mortgageId) ? mortgageId : '',
            bedrooms: beds,
            bathrooms: baths,
            square_footage: sqft,
          }
        : {}),
    };
    setSaving(true);
    try {
      const saved: { account_id: string } = await api(
        savedId ? `/manual-accounts/${encodeURIComponent(savedId)}` : '/manual-accounts',
        { method: savedId ? 'PUT' : 'POST', body },
      );
      setSavedId(saved.account_id);
      const before = account.account_id ? getAccountPeople(account) : { personId: null, onlyMe: people.onlyMe };
      await saveAccountPeople(saved.account_id, before, people);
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
    <Sheet
      title={account.account_id ? (account.name ?? '') : 'Add an account'}
      // An account that was added, though not whose it is, belongs in the list.
      onClose={savedId === account.account_id ? onClose : onSaved}
    >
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
                {people.onlyMe
                  ? 'Type the value in, and update it when it changes. The app doesn’t look up the value of a home only you see.'
                  : isOwner
                    ? 'Want the value to update itself? Add a free RentCast key in Settings › Keys and services. Until then, type the value in.'
                    : 'Type the value in, and update it when it changes.'}
              </p>
            )}
            {account.value_error && auto && (
              <ErrorNote error={new Error(`Last estimate failed: ${account.value_error}`)} />
            )}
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
          {people.onlyMe
            ? ''
            : debt
              ? 'Counts against your net worth and goes into the debt payoff plan. '
              : 'Counts toward your net worth. '}
          {kind === 'mortgage' || autoValue ? '' : 'Update the amount whenever it changes.'}
        </p>
        <AccountPeopleFields
          account={account}
          value={people}
          unlinksMortgage={Boolean(account.mortgage_account_id)}
          onChange={setPeople}
        />
        <ErrorNote error={error} />
        <button className="primary" disabled={saving}>
          Save
        </button>
        {(isOwner || account.private_from) && account.account_id && (
          <button type="button" className="secondary danger" onClick={remove}>
            Remove
          </button>
        )}
      </form>
    </Sheet>
  );
}
