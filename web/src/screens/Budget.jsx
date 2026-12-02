import { useState } from 'react';
import { api, fmt, fmt0, thisMonth } from '../api.js';
import { useApi, Header, MonthPicker, ErrorNote, Bar, Sheet } from '../components.jsx';
import { AlertsBell } from '../alerts.jsx';

export default function Budget({ navigate }) {
  const [month, setMonth] = useState(thisMonth());
  const { data, error, reload } = useApi(() => api(`/summary?month=${month}`), [month]);
  const [editing, setEditing] = useState(null);

  const expenses = data?.categories.filter((c) => c.kind === 'expense' && (c.budget > 0 || c.spent !== 0)) ?? [];
  const unbudgeted = data?.categories.filter((c) => c.kind === 'expense' && c.budget === 0 && c.spent === 0) ?? [];

  return (
    <>
      <Header title="Budget"><AlertsBell /></Header>
      <MonthPicker month={month} onChange={setMonth} />
      <ErrorNote error={error} onRetry={reload} />
      {data && (
        <>
          <section className="card stats">
            <div><span className="label">Income</span><strong>{fmt0(data.income)}</strong></div>
            <div><span className="label">Spent</span><strong>{fmt0(data.spent)}</strong></div>
            <div>
              <span className="label">Left over</span>
              <strong className={data.leftover < 0 ? 'neg' : 'pos'}>{fmt0(data.leftover)}</strong>
            </div>
          </section>
          <section className="card">
            <div className="row-head">
              <h2>Spending by category</h2>
              <span className="muted">{fmt0(data.spent)} of {fmt0(data.budgeted)}</span>
            </div>
            <ul className="list">
              {expenses.map((c) => (
                <li key={c.id}>
                  <button className="cat-row" onClick={() => setEditing(c)}>
                    <div className="cat-line">
                      <span>{c.name}</span>
                      <span className={c.remaining < 0 ? 'neg' : 'muted'}>
                        {c.budget > 0
                          ? c.remaining < 0 ? `${fmt0(-c.remaining)} over` : `${fmt0(c.remaining)} left`
                          : `${fmt0(c.spent)} spent`}
                      </span>
                    </div>
                    <Bar value={c.spent} max={c.budget} over={c.remaining < 0} />
                    <div className="cat-sub muted">{fmt(c.spent)}{c.budget > 0 ? ` of ${fmt0(c.budget)}` : ' · no budget set'}</div>
                  </button>
                </li>
              ))}
            </ul>
            {expenses.length === 0 && (
              <p className="empty">Nothing yet. Link an account under Accounts, then set budgets here.</p>
            )}
            {unbudgeted.length > 0 && (
              <details className="more">
                <summary>{unbudgeted.length} categories with no budget or spending</summary>
                <ul className="chips">
                  {unbudgeted.map((c) => <li key={c.id}><button className="chip" onClick={() => setEditing(c)}>{c.name}</button></li>)}
                </ul>
              </details>
            )}
          </section>
        </>
      )}
      {editing && (
        <EditBudget month={month} category={editing} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
          onShow={() => navigate('activity', { category_id: editing.id, month })} />
      )}
    </>
  );
}

function EditBudget({ month, category, onClose, onSaved, onShow }) {
  const [amount, setAmount] = useState(String(category.budget || ''));
  const [everyMonth, setEveryMonth] = useState(true);
  const [error, setError] = useState(null);

  const save = async (e) => {
    e.preventDefault();
    try {
      const value = Number(amount) || 0;
      if (everyMonth) await api(`/categories/${category.id}`, { method: 'PUT', body: { monthly_budget: value } });
      await api(`/budgets/${month}/${category.id}`, { method: 'PUT', body: { amount: value } });
      onSaved();
    } catch (err) { setError(err); }
  };

  return (
    <Sheet title={category.name} onClose={onClose}>
      <form onSubmit={save} className="form">
        <label htmlFor="budget-amount">Monthly budget</label>
        <div className="money-input">
          <span>$</span>
          <input id="budget-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        </div>
        <label className="check">
          <input type="checkbox" checked={everyMonth} onChange={(e) => setEveryMonth(e.target.checked)} />
          Use this for future months too
        </label>
        <ErrorNote error={error} />
        <button className="primary">Save</button>
        <button type="button" className="secondary" onClick={onShow}>See {category.name} transactions</button>
      </form>
    </Sheet>
  );
}
