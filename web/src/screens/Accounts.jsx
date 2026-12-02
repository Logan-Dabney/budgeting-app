import { useEffect, useState } from 'react';
import { usePlaidLink } from 'react-plaid-link';
import { api, fmt } from '../api.js';
import { useApi, Header, ErrorNote, Empty } from '../components.jsx';

const LINK_KEY = 'budget.pendingLink';

// Opens Plaid Link as soon as it's ready. Also handles coming back from a
// bank's own sign-in page (OAuth banks like Chase).
function PlaidLauncher({ token, kind, receivedRedirectUri, onLinked, onExit }) {
  const { open, ready } = usePlaidLink({
    token,
    receivedRedirectUri,
    onSuccess: async (publicToken, metadata) => {
      try { sessionStorage.removeItem(LINK_KEY); } catch { /* ignore */ }
      await onLinked({ public_token: publicToken, kind, institution: metadata.institution });
    },
    onExit: (err) => {
      try { sessionStorage.removeItem(LINK_KEY); } catch { /* ignore */ }
      onExit(err);
    },
  });
  useEffect(() => { if (ready) open(); }, [ready, open]);
  return null;
}

export default function Accounts() {
  const items = useApi(() => api('/items'), []);
  const accounts = useApi(() => api('/accounts'), []);
  const holdings = useApi(() => api('/holdings'), []);
  const [link, setLink] = useState(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const reloadAll = () => Promise.all([items.reload(), accounts.reload(), holdings.reload()]);

  // Returning from an OAuth bank sign-in.
  useEffect(() => {
    if (!window.location.search.includes('oauth_state_id')) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(LINK_KEY) || 'null');
      if (saved) setLink({ ...saved, receivedRedirectUri: window.location.href });
    } catch { /* ignore */ }
  }, []);

  const startLink = async (kind) => {
    setError(null);
    setBusy(true);
    try {
      const { link_token: token } = await api('/link/token', { method: 'POST', body: { kind } });
      try { sessionStorage.setItem(LINK_KEY, JSON.stringify({ token, kind })); } catch { /* ignore */ }
      setLink({ token, kind });
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  const onLinked = async (body) => {
    setLink(null);
    setStatus('Linking and pulling in your transactions…');
    try {
      const res = await api('/link/exchange', { method: 'POST', body });
      setStatus(res.sync?.error ? `Linked, but the first sync failed: ${res.sync.error}` : 'Linked.');
      if (window.location.search) window.history.replaceState(null, '', window.location.pathname + window.location.hash);
      await reloadAll();
    } catch (err) { setStatus(''); setError(err); }
  };

  const syncNow = async () => {
    setBusy(true);
    setStatus('Syncing…');
    try {
      const res = await api('/sync', { method: 'POST' });
      const failed = Object.entries(res).filter(([, r]) => r.error);
      setStatus(failed.length ? `Synced, with problems at ${failed.map(([n]) => n).join(', ')}.` : 'Up to date.');
      await reloadAll();
    } catch (err) { setStatus(''); setError(err); } finally { setBusy(false); }
  };

  const unlink = async (item) => {
    if (!window.confirm(`Unlink ${item.institution_name || 'this institution'}? Its transactions will be deleted from the app.`)) return;
    try { await api(`/items/${item.item_id}`, { method: 'DELETE' }); await reloadAll(); }
    catch (err) { setError(err); }
  };

  const total = (accounts.data ?? []).reduce((sum, a) => {
    if (a.balance_current == null) return sum;
    return sum + (a.type === 'credit' || a.type === 'loan' ? -a.balance_current : a.balance_current);
  }, 0);

  return (
    <>
      <Header title="Accounts">
        <button className="link" onClick={syncNow} disabled={busy}>Sync</button>
      </Header>
      {status && <p className="note" role="status">{status}</p>}
      <ErrorNote error={error || items.error || accounts.error} />

      {accounts.data?.length > 0 && (
        <section className="card hero">
          <span className="label">Net across accounts</span>
          <strong>{fmt(total)}</strong>
        </section>
      )}

      {items.data?.length === 0 && <Empty>No accounts linked yet.</Empty>}

      {items.data?.map((item) => {
        const accts = (accounts.data ?? []).filter((a) => a.item_id === item.item_id);
        return (
          <section key={item.item_id} className="card">
            <div className="row-head">
              <h2>{item.institution_name || 'Institution'}</h2>
              <button className="link danger" onClick={() => unlink(item)}>Unlink</button>
            </div>
            {item.last_error && (
              <p className="note error">
                {item.last_error.startsWith('ITEM_LOGIN_REQUIRED') ? 'This bank needs you to sign in again. Unlink and link it again.' : item.last_error}
              </p>
            )}
            <ul className="list tight">
              {accts.map((a) => (
                <li key={a.account_id} className="acct">
                  <div>
                    <span>{a.name}</span>
                    <span className="muted small">{[a.subtype, a.mask && `••${a.mask}`].filter(Boolean).join(' · ')}</span>
                  </div>
                  <strong className={a.type === 'credit' || a.type === 'loan' ? 'neg' : ''}>{fmt(a.balance_current)}</strong>
                </li>
              ))}
            </ul>
            {item.kind === 'investments' && (
              <ul className="list tight holdings">
                {(holdings.data ?? []).filter((h) => accts.some((a) => a.account_id === h.account_id)).map((h) => (
                  <li key={`${h.account_id}-${h.security_id}`} className="acct">
                    <div>
                      <span>{h.ticker || h.name}</span>
                      <span className="muted small">{h.security_type === "cash" ? "Uninvested cash" : `${h.quantity} shares`}{h.cost_basis ? ` · cost ${fmt(h.cost_basis)}` : ''}</span>
                    </div>
                    <strong>{fmt(h.institution_value)}</strong>
                  </li>
                ))}
              </ul>
            )}
            <p className="muted small">
              {item.last_synced_at ? `Last synced ${new Date(item.last_synced_at.replace(' ', 'T') + 'Z').toLocaleString()}` : 'Not synced yet'}
            </p>
          </section>
        );
      })}

      <section className="actions">
        <button className="primary" onClick={() => startLink('bank')} disabled={busy}>Link a bank or card</button>
        <button className="secondary" onClick={() => startLink('investments')} disabled={busy}>Link a brokerage (Robinhood)</button>
      </section>

      {link && (
        <PlaidLauncher {...link} onLinked={onLinked}
          onExit={(err) => { setLink(null); if (err) setError(new Error(err.display_message || err.error_message || 'Linking was cancelled.')); }} />
      )}
    </>
  );
}
