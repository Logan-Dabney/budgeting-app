import { useState } from 'react';
import { api, fmt0 } from '../api.js';
import { useApi, Header, ErrorNote, Sheet, Bar } from '../components.jsx';

const KINDS = { expense: 'Spending', income: 'Income', transfer: 'Ignored (transfers)' };

export default function Settings({ onSignOut }) {
  const cats = useApi(() => api('/categories'), []);
  const goals = useApi(() => api('/goals'), []);
  const rules = useApi(() => api('/rules'), []);
  const settings = useApi(() => api('/settings'), []);
  const [editCat, setEditCat] = useState(null);
  const [editGoal, setEditGoal] = useState(null);
  const [error, setError] = useState(null);

  const run = async (fn) => {
    setError(null);
    try { await fn(); } catch (err) { setError(err); }
  };

  return (
    <>
      <Header title="Settings" />
      <ErrorNote error={error} />

      <section className="card">
        <div className="row-head">
          <h2>Goals</h2>
          <button className="link" onClick={() => setEditGoal({})}>Add</button>
        </div>
        <ul className="list">
          {goals.data?.map((g) => (
            <li key={g.id}>
              <button className="cat-row" onClick={() => setEditGoal(g)}>
                <div className="cat-line">
                  <span>{g.name}</span>
                  <span className="muted">
                    {fmt0(g.saved_amount)}{g.target_amount ? ` of ${fmt0(g.target_amount)}` : g.is_emergency_fund ? ' · target set from your spending' : ''}
                  </span>
                </div>
                {g.target_amount > 0 && <Bar value={g.saved_amount} max={g.target_amount} />}
                {g.target_date && <div className="cat-sub muted">By {g.target_date}</div>}
              </button>
            </li>
          ))}
        </ul>
      </section>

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
      {editGoal && (
        <GoalSheet goal={editGoal} onClose={() => setEditGoal(null)}
          onSave={(body) => run(async () => {
            await api(editGoal.id ? `/goals/${editGoal.id}` : '/goals', { method: editGoal.id ? 'PUT' : 'POST', body });
            setEditGoal(null); await goals.reload();
          })}
          onDelete={editGoal.id && !editGoal.is_emergency_fund ? () => run(async () => {
            await api(`/goals/${editGoal.id}`, { method: 'DELETE' });
            setEditGoal(null); await goals.reload();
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

function GoalSheet({ goal, onClose, onSave, onDelete }) {
  const [name, setName] = useState(goal.name || '');
  const [target, setTarget] = useState(goal.target_amount != null ? String(goal.target_amount) : '');
  const [saved, setSaved] = useState(String(goal.saved_amount || ''));
  const [date, setDate] = useState(goal.target_date || '');
  return (
    <Sheet title={goal.id ? goal.name : 'New goal'} onClose={onClose}>
      <form className="form" onSubmit={(e) => {
        e.preventDefault();
        onSave({ name, target_amount: target === '' ? null : Number(target), saved_amount: Number(saved) || 0, target_date: date || null });
      }}>
        {!goal.is_emergency_fund && (<><label htmlFor="goal-name">Name</label><input id="goal-name" value={name} onChange={(e) => setName(e.target.value)} required /></>)}
        <label htmlFor="goal-target">Target</label>
        <div className="money-input"><span>$</span><input id="goal-target" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)}
          placeholder={goal.is_emergency_fund ? 'Leave empty to use months of spending' : ''} /></div>
        <label htmlFor="goal-saved">Saved so far</label>
        <div className="money-input"><span>$</span><input id="goal-saved" inputMode="decimal" value={saved} onChange={(e) => setSaved(e.target.value)} /></div>
        {!goal.is_emergency_fund && (
          <>
            <label htmlFor="goal-date">Target date (optional)</label>
            <input id="goal-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </>
        )}
        <button className="primary">Save</button>
        {onDelete && <button type="button" className="secondary danger" onClick={onDelete}>Delete goal</button>}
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
