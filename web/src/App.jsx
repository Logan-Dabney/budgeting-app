import { useEffect, useState } from 'react';
import { api, getPasscode, setPasscode, ApiError } from './api.js';
import Login from './screens/Login.jsx';
import Budget from './screens/Budget.jsx';
import Insights from './screens/Insights.jsx';
import Activity from './screens/Activity.jsx';
import MonthEnd from './screens/MonthEnd.jsx';
import Accounts from './screens/Accounts.jsx';
import Settings from './screens/Settings.jsx';

const TABS = [
  { id: 'budget', label: 'Budget', icon: 'M4 19V9m6 10V5m6 14v-7m4 7H2' },
  { id: 'activity', label: 'Activity', icon: 'M3 6h18M3 12h18M3 18h12' },
  { id: 'insights', label: 'Insights', icon: 'M3 17l5-5 4 4 8-9M15 7h5v5' },
  { id: 'month-end', label: 'Month end', icon: 'M12 3v18m0-18l-5 5m5-5l5 5M5 21h14' },
  { id: 'accounts', label: 'Accounts', icon: 'M3 10h18M5 10v8m4-8v8m6-8v8m4-8v8M3 21h18M12 3l9 5H3z' },
  { id: 'settings', label: 'Settings', icon: 'M12 15a3 3 0 100-6 3 3 0 000 6zm7.4-3a7.4 7.4 0 00-.1-1.3l2-1.6-2-3.4-2.4 1a7.6 7.6 0 00-2.2-1.3L14.4 2h-4l-.4 2.6a7.6 7.6 0 00-2.2 1.3l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 000 2.6l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 002.2 1.3l.4 2.6h4l.4-2.6a7.6 7.6 0 002.2-1.3l2.4 1 2-3.4-2-1.6c.1-.4.1-.9.1-1.3z' },
];

function readHash() {
  const [tab, query] = window.location.hash.replace(/^#\/?/, '').split('?');
  return { tab: TABS.some((t) => t.id === tab) ? tab : 'budget', params: new URLSearchParams(query || '') };
}

export default function App() {
  const [authed, setAuthed] = useState(null); // null = checking
  const [route, setRoute] = useState(readHash);

  useEffect(() => {
    const onHash = () => setRoute(readHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (!getPasscode()) return setAuthed(false);
    api('/items').then(() => setAuthed(true)).catch((e) => setAuthed(!(e instanceof ApiError && e.status === 401)));
  }, []);

  const navigate = (tab, params) => {
    window.location.hash = `/${tab}${params ? `?${new URLSearchParams(params)}` : ''}`;
  };
  const signOut = () => { setPasscode(''); setAuthed(false); };

  if (authed === null) return <div className="splash" aria-busy="true" />;
  if (!authed) return <Login onDone={() => setAuthed(true)} />;

  const screens = {
    budget: <Budget navigate={navigate} />,
    activity: <Activity params={route.params} navigate={navigate} />,
    insights: <Insights params={route.params} navigate={navigate} />,
    'month-end': <MonthEnd navigate={navigate} />,
    accounts: <Accounts />,
    settings: <Settings onSignOut={signOut} />,
  };

  return (
    <div className="app">
      <main className="screen" key={`${route.tab}-${route.params.get('view') || ''}`}>{screens[route.tab]}</main>
      <nav className="tabbar" aria-label="Sections">
        {TABS.map((t) => (
          <button key={t.id} className={route.tab === t.id ? 'tab active' : 'tab'} onClick={() => navigate(t.id)}
            aria-current={route.tab === t.id ? 'page' : undefined}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={t.icon} /></svg>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
