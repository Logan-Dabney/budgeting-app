import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Health, ServerInfo } from '../../shared/types/server.ts';
import { api, getToken, setToken, ApiError, faceIdOnThisDevice, setFaceIdOnThisDevice } from './api/client.ts';
import { upgradeStoredPasscode } from './api/auth.ts';
import { lockNow, LOCK_AFTER_MS } from './api/faceid.ts';
import Login from './screens/Login.tsx';
import Budget from './screens/Budget.tsx';
import Insights from './screens/Insights.tsx';
import Activity from './screens/Activity.tsx';
import Bills from './screens/Bills.tsx';
import MonthEnd from './screens/MonthEnd.tsx';
import Accounts from './screens/Accounts.tsx';
import Settings from './screens/Settings.tsx';
import AccountSetup from './screens/AccountSetup.tsx';
import People from './screens/People.tsx';
import Services from './screens/Services.tsx';
import { ErrorNote } from './components/ErrorNote.tsx';
import { ScreenBoundary } from './components/ScreenBoundary.tsx';
import { PersonContext } from './hooks/usePerson.ts';
import Report from './screens/Report.tsx';
import YearReview from './screens/YearReview.tsx';
import { setServerTimeZone } from './utils/dates.ts';

const TABS = [
  { id: 'budget', label: 'Budget', icon: 'M4 19V9m6 10V5m6 14v-7m4 7H2' },
  { id: 'activity', label: 'Activity', icon: 'M3 6h18M3 12h18M3 18h12' },
  { id: 'insights', label: 'Insights', icon: 'M3 17l5-5 4 4 8-9M15 7h5v5' },
  { id: 'bills', label: 'Bills', icon: 'M4 6h16v15H4zM4 11h16M8 3v4m8-4v4' },
  { id: 'accounts', label: 'Accounts', icon: 'M3 10h18M5 10v8m4-8v8m6-8v8m4-8v8M3 21h18M12 3l9 5H3z' },
];

// Screens you reach from a link, a notification or the header's gear, not the
// tab bar, and the tab that stays highlighted while they're open ('' for none).
const PAGES: Record<string, string> = {
  'month-end': 'budget',
  report: 'budget',
  year: 'insights',
  settings: '',
  'settings/accounts': '',
  'settings/services': '',
  'settings/people': '',
};

// Screens that change month in place, so a new month doesn't start them afresh.
const KEEPS_MONTH = ['budget', 'month-end'];

// Opens a tab or page, with its query parameters. replace: Back doesn't return to where you were.
export type Navigate = (tab: string, params?: Record<string, string | number>, options?: { replace?: boolean }) => void;

function readHash(): { tab: string; params: URLSearchParams } {
  const [hashTab, query] = window.location.hash.replace(/^#\/?/, '').split('?');
  // Back from a bank's own sign-in page (PLAID_REDIRECT_URI has no #): finish linking there.
  const tab = !hashTab && window.location.search.includes('oauth_state_id') ? 'settings/accounts' : hashTab;
  const params = new URLSearchParams(query || '');
  // Bills was a view of Insights: alerts sent before it got its own tab still lead there.
  if (tab === 'insights' && params.get('view') === 'bills') {
    params.delete('view');
    return { tab: 'bills', params };
  }
  const known = TABS.some((t) => t.id === tab) || tab in PAGES;
  return { tab: known ? tab : 'budget', params };
}

export default function App() {
  const [authed, setAuthed] = useState<boolean | null>(null); // null = checking
  const [faceIdLock, setFaceIdLock] = useState(false);
  const [lockCount, setLockCount] = useState(0);
  const [autoFaceId, setAutoFaceId] = useState(true);
  // Why the lock screen is showing, when it isn't because you opened the app or locked it.
  const [lockNotice, setLockNotice] = useState('');
  const [route, setRoute] = useState(readHash);
  // Demo mode (and its passcode hint) comes from /health, which doesn't need
  // the passcode; the version comes from /info once unlocked.
  const [info, setInfo] = useState<Partial<Health & ServerInfo> | null>(null);
  useEffect(() => {
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((h) => setInfo((i) => ({ ...i, ...h })))
      .catch(() => {});
  }, []);
  // Who is signed in comes with /info. Until it has loaded, what only the owner may use stays
  // hidden, so a failed load is asked again (infoTry) and Settings says so.
  const [infoFailed, setInfoFailed] = useState(false);
  const [infoTry, setInfoTry] = useState(0);
  useEffect(() => {
    if (!authed) return;
    let current = true; // false once locked: a late answer is about whoever was signed in before
    api('/info')
      .then((x) => {
        if (!current) return;
        if (x.timezone) setServerTimeZone(x.timezone);
        setInfo((i) => ({ ...i, ...x }));
        setInfoFailed(false);
      })
      .catch(() => {
        if (current) setInfoFailed(true);
      });
    return () => {
      current = false;
    };
  }, [authed, infoTry]);
  useEffect(() => {
    if (!infoFailed) return;
    const retry = () => {
      if (document.visibilityState === 'visible') setInfoTry((n) => n + 1);
    };
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    return () => {
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
    };
  }, [infoFailed]);
  const authedRef = useRef(authed);
  authedRef.current = authed;

  useEffect(() => {
    const onHash = () => setRoute(readHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // auto: ask for Face ID right away (opening the app), not after "Lock the app".
  const lock = (auto = true, notice = '') => {
    setLockNotice(notice);
    setFaceIdLock(faceIdOnThisDevice());
    setAutoFaceId(auto);
    setLockCount((n) => n + 1);
    setAuthed(false);
    // Someone else may sign in next.
    setInfo((i) => (i ? { ...i, person: undefined } : i));
    setInfoFailed(false);
  };

  useEffect(() => {
    if (faceIdOnThisDevice()) {
      // Face ID is on: always start at the lock screen. If the keys were
      // removed on the server, fall back to the passcode.
      api('/passkey/status')
        .then(({ enabled }) => {
          if (!enabled) setFaceIdOnThisDevice(false);
        })
        .catch(() => {})
        .finally(() => lock());
      return;
    }
    upgradeStoredPasscode().then(() => {
      if (!getToken()) return setAuthed(false);
      api('/items')
        .then(() => setAuthed(true))
        .catch((e) => setAuthed(!(e instanceof ApiError && e.status === 401)));
    });
  }, []);

  // Lock again when the app comes back after a while in the background, or
  // when the server says the session has ended.
  useEffect(() => {
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt && faceIdOnThisDevice() && Date.now() - hiddenAt > LOCK_AFTER_MS) {
        lockNow();
        lock();
      }
      hiddenAt = 0;
    };
    // Only when signed in: a wrong passcode on the lock screen also gets a 401.
    const onLocked = () => {
      if (authedRef.current) {
        setToken('');
        lock(false, 'Your session ended. Unlock to carry on.');
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('budget:locked', onLocked);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('budget:locked', onLocked);
    };
  }, []);

  // What makes it another screen (or another view, month or year of one, or its list to check), so it starts afresh, at the top.
  // Before the new screen's own effects, which may scroll to a card in it.
  const screenKey = `${route.tab}-${route.params.get('view') || ''}-${(!KEEPS_MONTH.includes(route.tab) && route.params.get('month')) || ''}-${route.params.get('year') || ''}-${route.params.get('check') || ''}`;
  useLayoutEffect(() => {
    // Not returned: newer browsers give a promise here, and React would call it as the cleanup.
    window.scrollTo(0, 0);
  }, [screenKey]);

  // Back opens at the top too. The browser's own scroll restore runs while the cards are still
  // loading, so it lands somewhere different each time.
  useEffect(() => {
    window.history.scrollRestoration = 'manual';
  }, []);

  const navigate: Navigate = (tab, params, { replace = false } = {}) => {
    const hash = `#/${tab}${params ? `?${new URLSearchParams(params as Record<string, string>)}` : ''}`;
    if (replace) window.location.replace(hash);
    else window.location.hash = hash;
  };
  const signOut = async () => {
    await lockNow();
    lock(false);
  };

  if (authed === null)
    return (
      <div className="splash" aria-busy="true">
        <img src="/icon.svg" alt="" width="72" height="72" />
        <p className="muted">Opening…</p>
      </div>
    );
  if (!authed)
    return (
      <Login
        key={lockCount}
        faceId={faceIdLock}
        autoFaceId={autoFaceId}
        demoPasscode={info?.demoPasscode}
        notice={lockNotice}
        onDone={() => setAuthed(true)}
      />
    );

  const screens: Record<string, ReactNode> = {
    budget: <Budget params={route.params} navigate={navigate} />,
    activity: <Activity params={route.params} navigate={navigate} />,
    insights: <Insights params={route.params} navigate={navigate} />,
    bills: <Bills params={route.params} navigate={navigate} />,
    'month-end': <MonthEnd params={route.params} navigate={navigate} />,
    report: <Report params={route.params} navigate={navigate} />,
    year: <YearReview params={route.params} navigate={navigate} />,
    accounts: <Accounts navigate={navigate} />,
    settings: <Settings onSignOut={signOut} info={info} params={route.params} />,
    'settings/accounts': <AccountSetup navigate={navigate} params={route.params} />,
    'settings/services': <Services params={route.params} />,
    'settings/people': <People />,
  };

  // Where not knowing who is signed in leaves something out.
  const needsPerson = route.tab.startsWith('settings') || route.params.get('view') === 'ask';

  const activeTab = PAGES[route.tab] ?? route.tab;

  return (
    <div className="app">
      {info?.demo && (
        <div className="demo-banner" role="note">
          Demo mode: everything here is made up.
        </div>
      )}
      <main className="screen" key={screenKey}>
        <PersonContext value={info?.person ?? null}>
          {infoFailed && !info?.person && needsPerson && (
            <ErrorNote
              error={new Error("Couldn't load who is signed in, so some of this is missing.")}
              onRetry={() => setInfoTry((n) => n + 1)}
            />
          )}
          <ScreenBoundary>{screens[route.tab]}</ScreenBoundary>
        </PersonContext>
      </main>
      <nav className="tabbar" aria-label="Sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={activeTab === t.id ? 'tab active' : 'tab'}
            onClick={() => navigate(t.id)}
            aria-current={activeTab === t.id ? 'page' : undefined}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d={t.icon} />
            </svg>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
