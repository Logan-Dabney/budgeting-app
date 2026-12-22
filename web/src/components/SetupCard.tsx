import type { ReactNode } from 'react';
import type { Navigate } from '../App.tsx';
import { PHONE_GUIDE_URL, PLAID_GUIDE_URL } from '../constants.ts';
import type { Item, ManualAccounts } from '../types/accounts.ts';
import type { ConfigSettings } from '../../../shared/types/config.ts';
import type { SuggestedBudgets } from '../../../shared/types/budget.ts';

const PLAID_CARD = '#/settings/services?card=plaid&from=budget';
const ACCOUNTS = '#/settings/accounts?from=budget';
// Alerts and Face ID work only at an HTTPS address (docs/phone.md).
const onHttps = () => window.location.protocol === 'https:';

/** What setup has got to, worked out from what exists, so it can't disagree with the app. */
export function setupProgress(items: Item[], own: ManualAccounts['accounts'], budgeted: boolean) {
  const testBanks = items.some((i) => i.sandbox);
  const hasAccounts = items.some((i) => !i.sandbox) || own.length > 0;
  // Budgets set from a test bank's made-up spending don't finish setup.
  const hasBudgets = budgeted && !testBanks;
  return { testBanks, hasAccounts, hasBudgets, done: hasAccounts && hasBudgets };
}

// Budget's first card on a new install: Plaid keys, accounts, budgets, each leading to the screen
// that does it.
export function SetupCard({
  navigate,
  config,
  items,
  own,
  budgeted,
  suggested,
  onFromSpending,
  onByHand,
  onHide,
}: {
  navigate: Navigate;
  /** GET /api/config, once it's in. */
  config: ConfigSettings | null;
  items: Item[];
  own: ManualAccounts['accounts'];
  /** Whether any category has a budget this month. */
  budgeted: boolean;
  suggested: SuggestedBudgets | null;
  onFromSpending: () => void;
  onByHand: () => void;
  onHide: () => void;
}) {
  const { testBanks, hasAccounts, hasBudgets, done } = setupProgress(items, own, budgeted);

  // Demo mode has nothing to set up.
  if (config?.editable === false) return null;

  const setting = (key: string) => config?.settings.find((s) => s.key === key);
  const set = (key: string) => {
    const s = setting(key);
    return Boolean(s && s.source !== 'default' && !s.unusable);
  };
  const hasKeys = set('PLAID_CLIENT_ID') && set('PLAID_SECRET');
  const sandbox = hasKeys && setting('PLAID_ENV')?.value === 'sandbox';

  return (
    <section className="card setup-card">
      <div className="row-head">
        <h2>{done ? 'You’re set up' : 'Set up your budget'}</h2>
        <button className="link" onClick={onHide}>
          Hide
        </button>
      </div>
      {testBanks && (
        <div className="note warn">
          <strong>These are made-up banks.</strong> You linked them with Plaid’s Sandbox keys. To use your own:
          <ol>
            <li>Clear any budget you set from their made-up spending. It stays otherwise.</li>
            <li>
              Unlink them in <a href={ACCOUNTS}>Manage accounts</a>.
            </li>
            <li>
              Ask Plaid for Production access (
              <a href={PLAID_GUIDE_URL} target="_blank" rel="noreferrer">
                how to
              </a>
              ), then switch to it, with its own secret, in <a href={PLAID_CARD}>Keys and services</a>.
            </li>
            <li>Link your real banks.</li>
          </ol>
        </div>
      )}
      <ol className="setup-steps">
        <Step done={hasKeys} title="Add your Plaid keys">
          {config && (
            <>
              <p>
                {!hasKeys
                  ? 'Plaid links your banks. Don’t use it? Skip this, and link with SimpleFIN or add accounts by hand.'
                  : sandbox
                    ? 'Keys saved, for Sandbox: it only links made-up banks.'
                    : 'Keys saved. Linking a bank shows whether they work.'}{' '}
                {!hasKeys && (
                  <a href={PLAID_GUIDE_URL} target="_blank" rel="noreferrer">
                    How to get keys
                  </a>
                )}
              </p>
              <button
                className={hasKeys ? 'link' : 'secondary'}
                onClick={() => navigate('settings/services', { card: 'plaid', from: 'budget' })}
              >
                {hasKeys ? 'Change keys' : 'Add keys'}
              </button>
            </>
          )}
        </Step>
        <Step done={hasAccounts} title="Add your accounts">
          {!hasAccounts && <p>Link a bank, card or brokerage, or add an account yourself.</p>}
          <button
            className={hasAccounts || testBanks ? 'link' : 'secondary'}
            onClick={() => navigate('settings/accounts', { from: 'budget' })}
          >
            {hasAccounts ? 'Add another' : 'Add accounts'}
          </button>
          {hasKeys && !set('PLAID_REDIRECT_URI') && <BankSites />}
        </Step>
        <Step done={hasBudgets} title="Set your budgets">
          {testBanks ? (
            <p>Do this once the made-up banks are gone.</p>
          ) : (
            <>
              {!hasBudgets && <BudgetsHint suggested={suggested} hasBank={items.some((i) => i.kind === 'bank')} />}
              {Boolean(suggested?.categories.length) && (
                <button className="secondary" onClick={onFromSpending}>
                  Set budgets from spending
                </button>
              )}
              <button className="link" onClick={onByHand}>
                Set them by hand
              </button>
            </>
          )}
        </Step>
      </ol>
      <details className="more">
        <summary>Worth turning on later</summary>
        <ul className="setup-extras">
          <li>
            <a href={PHONE_GUIDE_URL} target="_blank" rel="noreferrer">
              Use it on your phone
            </a>
          </li>
          {onHttps() ? (
            <>
              <li>
                <a href="#/settings?view=alerts">Alerts</a>
              </li>
              <li>
                <a href="#/settings?view=faceid">Face ID</a>
              </li>
            </>
          ) : (
            <li className="muted small">
              Alerts and Face ID need the app’s HTTPS address. The phone guide above sets one up.
            </li>
          )}
          <li>
            <a href="#/settings/services?card=backups&from=budget">Backups</a>
          </li>
          <li>
            <a href="#/settings/services?card=ask&from=budget">Ask questions about your budget</a>
          </li>
          <li>
            <a href="#/settings/services?card=home&from=budget">Home value</a>
          </li>
        </ul>
      </details>
    </section>
  );
}

function Step({ done, title, children }: { done: boolean; title: string; children: ReactNode }) {
  return (
    <li className={done ? 'setup-step done' : 'setup-step'}>
      <h3>
        {title}
        {done && <span className="sr-only"> (done)</span>}
      </h3>
      <div className="setup-body">{children}</div>
    </li>
  );
}

// Where budgets from spending stand.
function BudgetsHint({ suggested, hasBank }: { suggested: SuggestedBudgets | null; hasBank: boolean }) {
  if (!suggested) return null;
  if (!hasBank && !suggested.categories.length)
    return (
      <p role="status">
        No bank linked. Set budgets by hand, or start from what you spend: add your account in{' '}
        <a href={ACCOUNTS}>Manage accounts</a>, then import a bank file with at least one full month.
      </p>
    );
  const text = suggested.loading
    ? 'Still fetching your bank’s older transactions. This updates by itself.'
    : suggested.categories.length
      ? 'Start from what you usually spend, and change what you like.'
      : 'Not a full month of spending yet. Set budgets by hand now, or come back next month.';
  return <p role="status">{text}</p>;
}

// Banks that sign you in on their own site come back to an address Plaid has to know first. Saved
// here before it's on Plaid's list, it stops every bank from linking, so the order matters.
function BankSites() {
  const address = `${window.location.origin}/`;
  return (
    <details className="more">
      <summary>Chase, or another bank with its own sign-in page?</summary>
      <ol>
        <li>
          {onHttps() ? (
            <>
              Your address is <strong className="setup-address">{address}</strong>
            </>
          ) : (
            <>
              Open the app at its HTTPS address first. The{' '}
              <a href={PHONE_GUIDE_URL} target="_blank" rel="noreferrer">
                phone guide
              </a>{' '}
              sets one up.
            </>
          )}
        </li>
        <li>
          Add that address in{' '}
          <a href="https://dashboard.plaid.com/developers/api" target="_blank" rel="noreferrer">
            Plaid’s dashboard
          </a>
          , under Allowed redirect URIs.
        </li>
        <li>
          Then save it as the Return address in <a href={PLAID_CARD}>Keys and services</a>. Only once Plaid has it:
          before that, no bank will link.
        </li>
      </ol>
    </details>
  );
}
