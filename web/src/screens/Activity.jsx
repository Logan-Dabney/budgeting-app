import { useMemo, useState } from 'react';
import { api, fmt, dayLabel, thisMonth, monthLabel } from '../api.js';
import { useApi, Header, MonthPicker, ErrorNote, Empty, Sheet, CategoryIcon } from '../components.jsx';
import { TAX_TAG_OPTIONS } from './Taxes.jsx';

function bounds(month) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

export default function Activity({ params, navigate }) {
  const month = params.get('month') || thisMonth();
  const categoryId = params.get('category_id') || '';
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState(null);

  const setParam = (changes) => {
    const next = Object.fromEntries(params);
    Object.assign(next, changes);
    for (const k of Object.keys(next)) if (!next[k]) delete next[k];
    navigate('activity', next);
  };

  const { from, to } = bounds(month);
  const query = new URLSearchParams({ from, to, limit: 1000, ...(categoryId ? { category_id: categoryId } : {}) });
  const txns = useApi(() => api(`/transactions?${query}`), [month, categoryId]);
  const cats = useApi(() => api('/categories'), []);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = txns.data ?? [];
    return needle ? list.filter((t) => `${t.merchant_name || ''} ${t.name}`.toLowerCase().includes(needle)) : list;
  }, [txns.data, q]);

  const groups = useMemo(() => {
    const map = new Map();
    for (const t of filtered) {
      if (!map.has(t.date)) map.set(t.date, []);
      map.get(t.date).push(t);
    }
    return [...map.entries()];
  }, [filtered]);

  const categoryName = cats.data?.find((c) => String(c.id) === categoryId)?.name;

  return (
    <>
      <Header title="Activity" />
      <MonthPicker month={month} onChange={(m) => setParam({ month: m })} />
      <div className="filters">
        <input type="search" placeholder="Search merchants" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search transactions" />
        <select value={categoryId} onChange={(e) => setParam({ category_id: e.target.value })} aria-label="Filter by category">
          <option value="">All categories</option>
          {cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      <ErrorNote error={txns.error} onRetry={txns.reload} />
      {txns.data && filtered.length === 0 && (
        <Empty>No transactions{categoryName ? ` in ${categoryName}` : ''} for {monthLabel(month)}.</Empty>
      )}
      {groups.map(([date, list]) => (
        <section key={date} className="day">
          <h3>{dayLabel(date)}</h3>
          <ul className="card list tight">
            {list.map((t) => (
              <li key={t.transaction_id}>
                <button className="txn" onClick={() => setSelected(t)}>
                  <CategoryIcon name={t.category} small />
                  <div className="txn-main">
                    <span className="txn-name">{t.merchant_name || t.name}</span>
                    <span className="txn-meta muted">
                      {t.category || 'Uncategorized'}
                      {t.category_source === 'user' ? ' · set by you' : t.category_source === 'rule' ? ' · your rule' : ''}
                      {t.pending ? ' · pending' : ''}
                      {t.tax_tag ? ' · 🧾 tax' : ''}
                    </span>
                  </div>
                  <span className={t.amount < 0 ? 'amount pos' : 'amount'}>
                    {t.amount < 0 ? `+${fmt(-t.amount)}` : fmt(t.amount)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {selected && cats.data && (
        <Recategorize txn={selected} categories={cats.data} onClose={() => setSelected(null)}
          onSaved={() => { setSelected(null); txns.reload(); }} />
      )}
    </>
  );
}

function Recategorize({ txn, categories, onClose, onSaved }) {
  const [categoryId, setCategoryId] = useState(txn.category_id);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState(null);
  const who = txn.merchant_name || txn.name;

  const save = async (body) => {
    try {
      await api(`/transactions/${encodeURIComponent(txn.transaction_id)}`, { method: 'PATCH', body });
      onSaved();
    } catch (err) { setError(err); }
  };

  return (
    <Sheet title={who} onClose={onClose}>
      <dl className="facts">
        <div><dt>Amount</dt><dd>{txn.amount < 0 ? `+${fmt(-txn.amount)}` : fmt(txn.amount)}</dd></div>
        <div><dt>Date</dt><dd>{dayLabel(txn.date)}</dd></div>
        <div><dt>Account</dt><dd>{txn.account_name}</dd></div>
        {txn.name !== who && <div><dt>Description</dt><dd>{txn.name}</dd></div>}
      </dl>
      <form className="form" onSubmit={(e) => { e.preventDefault(); save({ category_id: Number(categoryId), remember }); }}>
        <label htmlFor="txn-cat">Category</label>
        <select id="txn-cat" value={categoryId ?? ''} onChange={(e) => setCategoryId(e.target.value)}>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Always put “{who}” here
        </label>
        <ErrorNote error={error} />
        <button className="primary">Save</button>
        {txn.category_source === 'user' && (
          <button type="button" className="secondary" onClick={() => save({ category_id: null })}>Let the app choose again</button>
        )}
      </form>
      <TaxTagPicker txn={txn} onSaved={onSaved} />
    </Sheet>
  );
}

// For the tax helper: mark a transaction as tax-related (or not).
function TaxTagPicker({ txn, onSaved }) {
  const [error, setError] = useState(null);
  const auto = txn.tax_tag_source === 'auto';
  const value = txn.tax_tag_set ?? (auto ? txn.tax_tag : 'none');
  const save = async (tag) => {
    try {
      await api(`/transactions/${encodeURIComponent(txn.transaction_id)}/tax`, { method: 'PUT', body: { tag } });
      onSaved();
    } catch (err) { setError(err); }
  };
  return (
    <div className="form tax-tag-form">
      <label htmlFor="txn-tax">Tax tag</label>
      <select id="txn-tax" value={value} onChange={(e) => save(e.target.value === 'auto' ? null : e.target.value)}>
        <option value="none">Not tax-related</option>
        {TAX_TAG_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        {txn.tax_tag_set && <option value="auto">Let the app decide</option>}
      </select>
      {auto && <p className="muted small">The app spotted this one. It's counted in Insights › Taxes.</p>}
      <ErrorNote error={error} />
    </div>
  );
}
