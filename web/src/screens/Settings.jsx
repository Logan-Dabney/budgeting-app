import { useEffect, useState } from 'react';
import { pushSupport, currentSubscription, enablePush, disablePush } from '../push.js';
import { api, fmt0 } from '../api.js';
import { useApi, Header, ErrorNote, Sheet } from '../components.jsx';

const KINDS = { expense: 'Spending', income: 'Income', transfer: 'Ignored (transfers)' };

export default function Settings({ onSignOut }) {
  const cats = useApi(() => api('/categories'), []);
  const rules = useApi(() => api('/rules'), []);
  const settings = useApi(() => api('/settings'), []);
  const [editCat, setEditCat] = useState(null);
  const [error, setError] = useState(null);

  const run = async (fn) => {
    setError(null);
    try { await fn(); } catch (err) { setError(err); }
  };

  return (
    <>
      <Header title="Settings" />
      <ErrorNote error={error} />

      <Notifications settings={settings.data} onSave={(body) => run(async () => { await api('/settings', { method: 'PUT', body }); await settings.reload(); })} />

      <section className="card">
        <div className="row-head">
          <h2>Categories</h2>
          <button className="link" onClick={() => setEditCat({ kind: 'expense', monthly_budget: 0 })}>Add</button>
        </div>
        <ul className="list tight">
          {cats.data?.map((c) => (
            <li key={c.id}>
              <button className="acct as-button" onClick={() => setEditCat(c)}>
                <div><span>{c.name}</span><span className="muted small">{KINDS[c.kind]}</span></div>
                {c.kind === 'expense' && <span className="muted">{c.monthly_budget ? `${fmt0(c.monthly_budget)}/mo` : 'No budget'}</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h2>Your rules</h2>
        {rules.data?.length === 0 && <p className="muted small">When you change a transaction's category and choose “Always put it here”, a rule shows up here.</p>}
        <ul className="list tight">
          {rules.data?.map((r) => (
            <li key={r.id} className="acct">
              <div><span>“{r.pattern}”</span><span className="muted small">→ {r.category}</span></div>
              <button className="link danger" onClick={() => run(async () => { await api(`/rules/${r.id}`, { method: 'DELETE' }); await rules.reload(); })}>Remove</button>
            </li>
          ))}
        </ul>
      </section>

      {settings.data && <Preferences value={settings.data} onSave={(body) => run(async () => { await api('/settings', { method: 'PUT', body }); await settings.reload(); })} />}

      <section className="actions">
        <button className="secondary" onClick={onSignOut}>Lock the app</button>
      </section>

      {editCat && (
        <CategorySheet category={editCat} onClose={() => setEditCat(null)}
          onSave={(body) => run(async () => {
            await api(editCat.id ? `/categories/${editCat.id}` : '/categories', { method: editCat.id ? 'PUT' : 'POST', body });
            setEditCat(null); await cats.reload();
          })}
          onDelete={editCat.id && editCat.name !== 'Uncategorized' ? () => run(async () => {
            if (!window.confirm(`Delete ${editCat.name}? Its transactions will be sorted again automatically.`)) return;
            await api(`/categories/${editCat.id}`, { method: 'DELETE' });
            setEditCat(null); await Promise.all([cats.reload(), rules.reload()]);
          }) : null} />
      )}
    </>
  );
}

function CategorySheet({ category, onClose, onSave, onDelete }) {
  const [name, setName] = useState(category.name || '');
  const [kind, setKind] = useState(category.kind || 'expense');
  const [budget, setBudget] = useState(String(category.monthly_budget || ''));
  return (
    <Sheet title={category.id ? 'Edit category' : 'New category'} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); onSave({ name, kind, monthly_budget: Number(budget) || 0 }); }}>
        <label htmlFor="cat-name">Name</label>
        <input id="cat-name" value={name} onChange={(e) => setName(e.target.value)} required />
        <label htmlFor="cat-kind">Counts as</label>
        <select id="cat-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {kind === 'expense' && (
          <>
            <label htmlFor="cat-budget">Monthly budget</label>
            <div className="money-input"><span>$</span><input id="cat-budget" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} /></div>
          </>
        )}
        <button className="primary">Save</button>
        {onDelete && <button type="button" className="secondary danger" onClick={onDelete}>Delete category</button>}
      </form>
    </Sheet>
  );
}

function Preferences({ value, onSave }) {
  const [months, setMonths] = useState(String(value.emergencyFundMonths));
  const [invest, setInvest] = useState(String(Math.round(value.investShare * 100)));
  return (
    <section className="card">
      <h2>Leftover money</h2>
      <form className="form" onSubmit={(e) => { e.preventDefault(); onSave({ emergencyFundMonths: Number(months), investShare: Number(invest) / 100 }); }}>
        <label htmlFor="pref-months">Emergency fund size (months of spending)</label>
        <input id="pref-months" inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} />
        <label htmlFor="pref-invest">Of what's left at the end, invest this share (%)</label>
        <input id="pref-invest" inputMode="numeric" value={invest} onChange={(e) => setInvest(e.target.value)} />
        <p className="muted small">The rest goes to savings, or to a goal without a date if you have one.</p>
        <button className="secondary">Save</button>
      </form>
    </section>
  );
}

function Notifications({ settings, onSave }) {
  const support = pushSupport();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(null);
  const [percent, setPercent] = useState('');
  const [large, setLarge] = useState('');
  const [hour, setHour] = useState('18');
  const [digest, setDigest] = useState(true);

  useEffect(() => {
    if (support.supported) currentSubscription().then((s) => setOn(Boolean(s))).catch(() => {});
  }, [support.supported]);
  useEffect(() => {
    if (!settings) return;
    setPercent(String(settings.budgetAlertPercent));
    setLarge(String(settings.largeChargeAmount));
    setHour(String(settings.digestHour));
    setDigest(settings.digestEnabled);
  }, [settings]);

  const toggle = async () => {
    setBusy(true); setError(null); setMessage('');
    try {
      if (on) { await disablePush(); setOn(false); }
      else { await enablePush(); setOn(true); setMessage('Notifications are on.'); }
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  const test = async () => {
    setError(null);
    try { const r = await api('/push/test', { method: 'POST' }); setMessage(r.sent ? 'Test sent.' : 'No phone is signed up yet.'); }
    catch (err) { setError(err); }
  };

  return (
    <section className="card">
      <h2>Notifications</h2>
      {!support.supported
        ? <p className="muted small">{support.reason}</p>
        : (
          <div className="form">
            <p className="muted small">Get a notification when a category is close to its limit, a large charge posts, a bill goes up, and every Sunday evening with your week.</p>
            <button className={on ? 'secondary' : 'primary'} onClick={toggle} disabled={busy}>
              {busy ? 'One moment…' : on ? 'Turn off on this phone' : 'Turn on notifications'}
            </button>
            {on && <button className="secondary" onClick={test}>Send a test</button>}
          </div>
        )}
      {message && <p className="note" role="status">{message}</p>}
      <ErrorNote error={error} />
      {settings && (
        <form className="form" onSubmit={(e) => {
          e.preventDefault();
          onSave({ budgetAlertPercent: Number(percent), largeChargeAmount: Number(large), digestHour: Number(hour), digestEnabled: digest });
          setMessage('Saved.');
        }}>
          <label htmlFor="n-percent">Warn when a category reaches (% of budget)</label>
          <input id="n-percent" inputMode="numeric" value={percent} onChange={(e) => setPercent(e.target.value)} />
          <label htmlFor="n-large">Tell me about any charge over</label>
          <div className="money-input"><span>$</span><input id="n-large" inputMode="numeric" value={large} onChange={(e) => setLarge(e.target.value)} /></div>
          <label className="check">
            <input type="checkbox" checked={digest} onChange={(e) => setDigest(e.target.checked)} />
            Sunday summary of my week
          </label>
          {digest && (
            <>
              <label htmlFor="n-hour">Send it at</label>
              <select id="n-hour" value={hour} onChange={(e) => setHour(e.target.value)}>
                {[8, 9, 10, 12, 15, 17, 18, 19, 20, 21].map((h) => (
                  <option key={h} value={h}>{h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`}</option>
                ))}
              </select>
            </>
          )}
          <button className="secondary">Save</button>
        </form>
      )}
    </section>
  );
}
