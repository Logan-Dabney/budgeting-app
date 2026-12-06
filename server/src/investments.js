// The investment view: what you hold across brokerages (Robinhood etc.),
// what it cost, how it's split up, and dividends and deposits over time.
import { addDays } from './dates.js';
import { netWorthHistory } from './networth.js';

const round2 = (n) => Math.round(n * 100) / 100;
const pct = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);

// Plaid security types, in the order they're shown.
export const ASSET_CLASSES = [
  { id: 'stocks', label: 'Stocks', types: ['equity'] },
  { id: 'etfs', label: 'ETFs', types: ['etf'] },
  { id: 'funds', label: 'Funds', types: ['mutual fund'] },
  { id: 'bonds', label: 'Bonds', types: ['fixed income'] },
  { id: 'crypto', label: 'Crypto', types: ['cryptocurrency'] },
  { id: 'options', label: 'Options', types: ['derivative'] },
  { id: 'cash', label: 'Cash', types: ['cash'] },
  { id: 'other', label: 'Other', types: [] },
];
const CLASS_BY_TYPE = new Map(ASSET_CLASSES.flatMap((c) => c.types.map((t) => [t, c.id])));
const classOf = (securityType) => CLASS_BY_TYPE.get(securityType) ?? 'other';

const isInvestmentAccount = "(a.type IN ('investment', 'brokerage'))";

export function investmentSummary(db, today) {
  const accounts = db
    .prepare(
      `
    SELECT a.account_id, a.name, a.subtype, a.balance_current, a.updated_at, i.institution_name, i.kind
    FROM accounts a JOIN items i USING (item_id) WHERE ${isInvestmentAccount}
    ORDER BY a.balance_current DESC`,
    )
    .all();
  const holdings = db
    .prepare(
      `
    SELECT h.*, a.name AS account_name FROM holdings h JOIN accounts a USING (account_id)
    WHERE ${isInvestmentAccount}`,
    )
    .all();

  const byAccount = new Map(accounts.map((a) => [a.account_id, []]));
  for (const h of holdings) byAccount.get(h.account_id)?.push(h);

  const classTotals = new Map();
  const addTo = (cls, v) => classTotals.set(cls, (classTotals.get(cls) ?? 0) + v);
  let total = 0,
    costBasis = 0,
    gainValue = 0;
  const accountRows = [];

  for (const a of accounts) {
    const hs = byAccount.get(a.account_id);
    const held = hs.reduce((s, h) => s + (h.institution_value ?? 0), 0);
    // The account balance is what net worth uses, so it's the total here too.
    // Anything the holdings don't cover is shown as cash.
    const value = a.balance_current ?? held;
    total += value;
    if (hs.length) {
      for (const h of hs) addTo(classOf(h.security_type), h.institution_value ?? 0);
      if (value - held > 0.5) addTo('cash', value - held);
    } else {
      // A manual account or a brokerage with no holdings yet.
      addTo(a.subtype === 'crypto' ? 'crypto' : 'other', value);
    }
    let accountGain = null;
    for (const h of hs) {
      if (h.cost_basis == null || h.security_type === 'cash') continue;
      costBasis += h.cost_basis;
      gainValue += h.institution_value ?? 0;
      accountGain = (accountGain ?? 0) + (h.institution_value ?? 0) - h.cost_basis;
    }
    accountRows.push({
      account_id: a.account_id,
      name: a.name,
      institution: a.kind === 'manual' ? 'Added by you' : a.institution_name,
      manual: a.kind === 'manual',
      value: round2(value),
      gain: accountGain == null ? null : round2(accountGain),
      updated_at: a.updated_at,
    });
  }

  const positions = holdings
    .map((h) => {
      const value = h.institution_value ?? 0;
      const gain = h.cost_basis == null || h.security_type === 'cash' ? null : round2(value - h.cost_basis);
      return {
        account_id: h.account_id,
        account_name: h.account_name,
        security_id: h.security_id,
        ticker: h.ticker,
        name: h.name,
        asset_class: classOf(h.security_type),
        security_type: h.security_type,
        quantity: h.quantity,
        price: h.institution_price,
        value: round2(value),
        cost_basis: h.cost_basis,
        avg_cost: h.cost_basis != null && h.quantity ? round2(h.cost_basis / h.quantity) : null,
        gain,
        gain_pct: gain == null || !h.cost_basis ? null : pct(gain, h.cost_basis),
        weight_pct: pct(value, total),
      };
    })
    .sort((x, y) => y.value - x.value);

  const allocation = ASSET_CLASSES.filter((c) => Math.abs(classTotals.get(c.id) ?? 0) >= 0.005)
    .map((c) => ({
      id: c.id,
      label: c.label,
      value: round2(classTotals.get(c.id)),
      pct: pct(classTotals.get(c.id), total),
    }))
    .sort((x, y) => y.value - x.value);

  const gain = round2(gainValue - costBasis);
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const yearAgo = addDays(today, -365);
  const sum = (sql, ...args) => round2(db.prepare(sql).get(...args).n ?? 0);
  // Plaid: amount is positive when cash leaves the account, so dividends are negative.
  const income = {
    dividends_ytd: sum(
      `SELECT -SUM(amount) AS n FROM investment_transactions
      WHERE subtype IN ('dividend', 'qualified dividend', 'non-qualified dividend', 'interest') AND date >= ?`,
      yearStart,
    ),
    dividends_12m: sum(
      `SELECT -SUM(amount) AS n FROM investment_transactions
      WHERE subtype IN ('dividend', 'qualified dividend', 'non-qualified dividend', 'interest') AND date >= ?`,
      yearAgo,
    ),
    deposits_12m: sum(
      `SELECT -SUM(amount) AS n FROM investment_transactions
      WHERE type = 'cash' AND subtype IN ('deposit', 'contribution') AND date >= ?`,
      yearAgo,
    ),
    withdrawals_12m: sum(
      `SELECT SUM(amount) AS n FROM investment_transactions
      WHERE type = 'cash' AND subtype IN ('withdrawal', 'distribution') AND date >= ?`,
      yearAgo,
    ),
  };

  const activity = db
    .prepare(
      `
    SELECT t.investment_transaction_id AS id, t.date, t.name, t.type, t.subtype, t.quantity, t.price, t.amount,
      t.ticker, a.name AS account_name
    FROM investment_transactions t JOIN accounts a USING (account_id)
    ORDER BY t.date DESC, t.investment_transaction_id LIMIT 25`,
    )
    .all();

  return {
    total: round2(total),
    cost_basis: round2(costBasis),
    gain,
    gain_pct: costBasis ? pct(gain, costBasis) : null,
    has_cost_basis: costBasis > 0,
    allocation,
    accounts: accountRows,
    holdings: positions,
    income,
    activity,
  };
}

// The investments line from the daily net worth snapshots.
export function investmentHistory(db, fromDate) {
  const { points, current } = netWorthHistory(db, fromDate);
  const series = points.map((p) => ({ date: p.date, value: p.investments }));
  const first = series[0];
  return {
    points: series,
    change: first ? round2(current.investments - first.value) : 0,
    since: first?.date ?? null,
  };
}
