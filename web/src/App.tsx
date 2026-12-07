import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Health, ServerInfo } from '../../shared/types/server.ts';
import { api, getToken, setToken, ApiError, faceIdOnThisDevice, setFaceIdOnThisDevice } from './api/client.ts';
import { upgradeStoredPasscode } from './api/auth.ts';
import { lockNow, LOCK_AFTER_MS } from './api/faceid.ts';
import Login from './screens/Login.tsx';
import Budget from './screens/Budget.tsx';
import Insights from './screens/Insights.tsx';
import Activity from './screens/Activity.tsx';
import MonthEnd from './screens/MonthEnd.tsx';
import Accounts from './screens/Accounts.tsx';
import Settings from './screens/Settings.tsx';
import Report from './screens/Report.tsx';
import { setServerTimeZone } from './utils/dates.ts';

const TABS = [
  { id: 'budget', label: 'Budget', icon: 'M4 19V9m6 10V5m6 14v-7m4 7H2' },
  { id: 'activity', label: 'Activity', icon: 'M3 6h18M3 12h18M3 18h12' },
  { id: 'insights', label: 'Insights', icon: 'M3 17l5-5 4 4 8-9M15 7h5v5' },
  { id: 'month-end', label: 'Month end', icon: 'M12 3v18m0-18l-5 5m5-5l5 5M5 21h14' },
  { id: 'accounts', label: 'Accounts', icon: 'M3 10h18M5 10v8m4-8v8m6-8v8m4-8v8M3 21h18M12 3l9 5H3z' },
  {
    id: 'settings',
    label: 'Settings',
    icon: 'M12 15a3 3 0 100-6 3 3 0 000 6zm7.4-3a7.4 7.4 0 00-.1-1.3l2-1.6-2-3.4-2.4 1a7.6 7.6 0 00-2.2-1.3L14.4 2h-4l-.4 2.6a7.6 7.6 0 00-2.2 1.3l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 000 2.6l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 002.2 1.3l.4 2.6h4l.4-2.6a7.6 7.6 0 002.2-1.3l2.4 1 2-3.4-2-1.6c.1-.4.1-.9.1-1.3z',
  },
];

// Screens you reach from a link or notification, not the tab bar, and the tab
// that stays highlighted while they're open.
const PAGES: Record<string, string> = { report: 'month-end' };

// Opens a tab or page, with its query parameters.
export type Navigate = (tab: string, params?: Record<string, string | number>) => void;

function readHash(): { tab: string; params: URLSearchParams } {
  const [tab, query] = window.location.hash.replace(/^#\/?/, '').split('?');
  const known = TABS.some((t) => t.id === tab) || tab in PAGES;
  return { tab: known ? tab : 'budget', params: new URLSearchParams(query || '') };
}

export default function App() {
  const [authed, setAuthed] = useState<boolean | null>(null); // null = checking
  const [faceIdLock, setFaceIdLock] = useState(false);
  const [lockCount, setLockCount] = useState(0);
  const [autoFaceId, setAutoFaceId] = useState(true);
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
  useEffect(() => {
    if (!authed) return;
    api('/info')
      .then((x) => {
        if (x.timezone) setServerTimeZone(x.timezone);
        setInfo((i) => ({ ...i, ...x }));
      })
      .catch(() => {});
  }, [authed]);
  const authedRef = useRef(authed);
  authedRef.current = authed;

  useEffect(() => {
    const onHash = () => setRoute(readHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // auto: ask for Face ID right away (opening the app), not after "Lock the app".
  const lock = (auto = true) => {
    setFaceIdLock(faceIdOnThisDevice());
    setAutoFaceId(auto);
    setLockCount((n) => n + 1);
    setAuthed(false);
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
        lock(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('budget:locked', onLocked);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('budget:locked', onLocked);
    };
  }, []);

  const navigate: Navigate = (tab, params) => {
    window.location.hash = `/${tab}${params ? `?${new URLSearchParams(params as Record<string, string>)}` : ''}`;
  };
  const signOut = async () => {
    await lockNow();
    lock(false);
  };

  if (authed === null) return <div className="splash" aria-busy="true" />;
  if (!authed)
    return (
      <Login
        key={lockCount}
        faceId={faceIdLock}
        autoFaceId={autoFaceId}
        demoPasscode={info?.demoPasscode}
        onDone={() => setAuthed(true)}
      />
    );

  const screens: Record<string, ReactNode> = {
    budget: <Budget navigate={navigate} />,
    activity: <Activity params={route.params} navigate={navigate} />,
    insights: <Insights params={route.params} navigate={navigate} />,
    'month-end': <MonthEnd params={route.params} navigate={navigate} />,
    report: <Report params={route.params} navigate={navigate} />,
    accounts: <Accounts navigate={navigate} />,
    settings: <Settings onSignOut={signOut} info={info} />,
  };

  const activeTab = PAGES[route.tab] ?? route.tab;

  return (
    <div className="app">
      {info?.demo && (
        <div className="demo-banner" role="note">
          Demo mode: everything here is made up.
        </div>
      )}
      <main
        className="screen"
        key={`${route.tab}-${route.params.get('view') || ''}-${route.params.get('month') || ''}`}
      >
        {screens[route.tab]}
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
