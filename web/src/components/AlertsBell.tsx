import { useEffect, useState } from 'react';
import { api } from '../api/client.ts';
import { Sheet } from './Sheet.tsx';
import { store } from '../utils/storage.ts';

const ICON: Record<string, string> = {
  budget: '◔',
  large: '$',
  price: '↑',
  lowbalance: '!',
  subscription: '↻',
  refund: '↩',
  digest: '✦',
  report: '★',
  test: '•',
};

function timeAgo(sqlTime: string) {
  const t = new Date(sqlTime.replace(' ', 'T') + 'Z');
  const mins = Math.round((Date.now() - t.getTime()) / 60000);
  if (mins < 60) return `${Math.max(1, mins)}m ago`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)}h ago`;
  return t.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// GET /api/alerts.
interface AlertList {
  unread: number;
  alerts: {
    id: number;
    kind: string;
    title: string;
    body: string;
    url: string | null;
    read: boolean | number;
    created_at: string;
  }[];
}

// Bell in the header with a count of unread alerts; tapping opens the list.
export function AlertsBell() {
  const [data, setData] = useState<AlertList | null>(null);
  const [open, setOpen] = useState(false);
  const load = () =>
    api('/alerts')
      .then(setData)
      .catch(() => {});
  useEffect(() => {
    load();
  }, []);

  const show = async () => {
    setOpen(true);
    if (data?.unread) {
      await api('/alerts/read', { method: 'POST' }).catch(() => {});
      setData((d) => d && { ...d, unread: 0 });
    }
  };

  return (
    <>
      <button
        className="header-btn bell"
        onClick={show}
        aria-label={`Alerts${data?.unread ? `, ${data.unread} new` : ''}`}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 16V11a6 6 0 1112 0v5l1.5 2h-15zM10 20a2 2 0 004 0" />
        </svg>
        {data && data.unread > 0 && <span className="badge">{data.unread > 9 ? '9+' : data.unread}</span>}
      </button>
      {open && (
        <Sheet
          title="Alerts"
          onClose={() => {
            setOpen(false);
            load();
          }}
        >
          {data?.alerts.length === 0 && (
            <p className="empty">
              No alerts yet. You'll see budget warnings, large charges, new subscriptions, refunds, your Sunday digest
              and your monthly report here.
            </p>
          )}
          <ul className="list">
            {data?.alerts.map((a) => (
              <li key={a.id}>
                {a.url ? (
                  <a className={rowClass(a.read)} href={a.url} onClick={() => setOpen(false)}>
                    <AlertRow alert={a} />
                  </a>
                ) : (
                  <div className={rowClass(a.read)}>
                    <AlertRow alert={a} />
                  </div>
                )}
              </li>
            ))}
          </ul>
          <a
            className="link sheet-foot-link"
            href="#/settings"
            onClick={() => {
              // Opens the Alerts card in Settings.
              store.set('budget.open.settings.notifications', '1');
              setOpen(false);
            }}
          >
            Alert settings{' '}
            <span className="link-arrow" aria-hidden="true">
              ›
            </span>
          </a>
        </Sheet>
      )}
    </>
  );
}

const rowClass = (read: boolean | number) => (read ? 'alert-row' : 'alert-row unread');

function AlertRow({ alert: a }: { alert: AlertList['alerts'][number] }) {
  return (
    <>
      <span className={`alert-icon ${a.kind}`} aria-hidden="true">
        {ICON[a.kind] || '•'}
      </span>
      <span className="alert-text">
        <strong>{a.title}</strong>
        <span className="muted small">{a.body}</span>
      </span>
      <span className="muted small nowrap">{timeAgo(a.created_at)}</span>
    </>
  );
}
