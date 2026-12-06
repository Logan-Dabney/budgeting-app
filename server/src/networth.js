// Net worth = bank and brokerage balances, plus things you own like your home,
// minus credit cards and loans.
const round2 = (n) => Math.round(n * 100) / 100;

export function currentNetWorth(db) {
  const accounts = db.prepare('SELECT type, subtype, balance_current FROM accounts').all();
  let cash = 0,
    investments = 0,
    other = 0,
    liabilities = 0,
    home = 0,
    mortgage = 0;
  for (const a of accounts) {
    const bal = a.balance_current ?? 0;
    if (a.type === 'other' && a.subtype === 'property') home += bal;
    if (a.type === 'loan' && a.subtype === 'mortgage') mortgage += bal;
    if (a.type === 'depository') cash += bal;
    else if (a.type === 'investment' || a.type === 'brokerage') investments += bal;
    else if (a.type === 'credit' || a.type === 'loan') liabilities += bal;
    else other += bal;
  }
  return {
    cash: round2(cash),
    investments: round2(investments),
    other_assets: round2(other),
    liabilities: round2(liabilities),
    net_worth: round2(cash + investments + other - liabilities),
    // Part of other_assets and liabilities above; shown on their own, not stored in snapshots.
    home_value: round2(home),
    home_equity: home > 0 ? round2(home - mortgage) : null,
  };
}

export function recordNetWorth(db, date) {
  if (db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n === 0) return null;
  const { home_value: _h, home_equity: _e, ...nw } = currentNetWorth(db);
  db.prepare(
    `INSERT INTO net_worth_snapshots (date, cash, investments, other_assets, liabilities, net_worth)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(date) DO UPDATE SET cash = excluded.cash, investments = excluded.investments,
      other_assets = excluded.other_assets, liabilities = excluded.liabilities, net_worth = excluded.net_worth`,
  ).run(date, nw.cash, nw.investments, nw.other_assets, nw.liabilities, nw.net_worth);
  return { date, ...nw };
}

export function netWorthHistory(db, fromDate) {
  const points = db.prepare('SELECT * FROM net_worth_snapshots WHERE date >= ? ORDER BY date').all(fromDate);
  const current = currentNetWorth(db);
  const first = points[0];
  return {
    current,
    points,
    change: first ? round2(current.net_worth - first.net_worth) : 0,
    since: first?.date ?? null,
  };
}
